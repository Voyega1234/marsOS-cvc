<?php
/**
 * Import state machine: status, validate-package, begin/part/commit/step/cancel, job view.
 * receiving -> validating -> snapshotting -> applying -> verifying -> done
 * A failure while applying/verifying rolls back automatically.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Import {

	/* =====================================================================
	 * GET /status
	 * ===================================================================== */

	public static function status() {
		$s    = Marsos_Bridge_Plugin::settings();
		$lock = Marsos_Bridge_Jobs::current_lock();
		$last = null;
		foreach ( Marsos_Bridge_Jobs::all( 20 ) as $job ) {
			if ( 'import' === $job['kind'] && Marsos_Bridge_Jobs::is_terminal( $job['state'] ) ) {
				$last = array(
					'jobId'       => $job['jobId'],
					'state'       => $job['state'],
					'packageHash' => $job['packageHash'],
					'finishedAt'  => $job['finishedAt'],
				);
				break;
			}
		}
		list( $pages, $deleted, $sum ) = Marsos_Bridge_Drift::report();
		$kit_id     = Marsos_Bridge_Apply_Kit::kit_id();
		$kit_pushed = $kit_id ? (string) get_post_meta( $kit_id, '_marsos_pushed_sha256', true ) : '';
		$kit_now    = $kit_id ? Marsos_Bridge_Apply_Kit::current_hash() : null;
		$kit_state  = $kit_id ? Marsos_Bridge_Drift::kit_state( $kit_pushed, (string) $kit_now ) : 'unknown';
		return array(
			'bridgeVersion' => MARSOS_BRIDGE_VERSION,
			'api'           => MARSOS_BRIDGE_API,
			'site'          => array( 'url' => home_url(), 'name' => get_bloginfo( 'name' ) ),
			'connection'    => array(
				'pinned'    => (int) $s['pinUserId'] > 0,
				'pinUserId' => (int) $s['pinUserId'],
				'pinnedAt'  => '' === $s['pinnedAt'] ? null : $s['pinnedAt'],
			),
			'activeJob'     => $lock ? array( 'jobId' => $lock['jobId'], 'kind' => $lock['kind'] ) : null,
			'lastImport'    => $last,
			'pages'         => $pages,
			'deletedPages'  => $deleted,
			'driftSummary'  => $sum,
			'kit'           => array(
				'id'            => $kit_id,
				'pushedSha256'  => '' === $kit_pushed ? null : $kit_pushed,
				'currentSha256' => $kit_now,
				'state'         => $kit_state,
				'drift'         => 'changed' === $kit_state,
			),
		);
	}

	/* =====================================================================
	 * Shared checks
	 * ===================================================================== */

	private static function parse( $raw ) {
		$d = json_decode( (string) $raw, true, 512 );
		return ( JSON_ERROR_NONE === json_last_error() && is_array( $d ) ) ? $d : null;
	}

	private static function media_ids( $node, &$out ) {
		if ( ! is_array( $node ) ) {
			return;
		}
		if ( isset( $node['url'], $node['id'] ) && is_int( $node['id'] ) && $node['id'] > 0 ) {
			$out[] = $node['id'];
		}
		foreach ( $node as $v ) {
			if ( is_array( $v ) ) {
				self::media_ids( $v, $out );
			}
		}
	}

	/**
	 * Validate decoded package files.
	 *
	 * @param array $docs path => decoded document.
	 * @return array array(errors, warnings)
	 */
	public static function check_docs( $docs ) {
		$errors   = array();
		$warnings = array();
		$merge    = function ( $list ) use ( &$errors ) {
			foreach ( $list as $i ) {
				$errors[] = $i;
			}
		};
		if ( isset( $docs['required-dependencies.json'] ) ) {
			$merge( Marsos_Bridge_Validator::validate_dependencies( $docs['required-dependencies.json'], 'required-dependencies.json' ) );
		} elseif ( ! Marsos_Bridge_Capabilities::elementor_supported() ) {
			$errors[] = array( 'code' => 'E_CAP_ELEMENTOR', 'path' => 'required-dependencies.json', 'pointer' => '', 'message' => 'Elementor is missing or too old.' );
		}
		$ds     = isset( $docs['design-system.json'] ) ? $docs['design-system.json'] : array();
		$assets = isset( $docs['assets/index.json'] ) ? $docs['assets/index.json'] : array();
		if ( isset( $docs['design-system.json'] ) ) {
			$merge( Marsos_Bridge_Validator::validate_design_system( $ds, 'design-system.json' ) );
		}
		if ( isset( $docs['site-settings.json'] ) ) {
			$merge( Marsos_Bridge_Validator::validate_site_settings( $docs['site-settings.json'], 'site-settings.json' ) );
		}
		$att_ids = array();
		if ( isset( $docs['assets/index.json'] ) ) {
			$issues = Marsos_Bridge_Validator::validate_assets_index( $assets, 'assets/index.json' );
			$merge( $issues );
			if ( empty( $issues ) ) {
				foreach ( $assets as $row ) {
					$att_ids[] = (int) $row['attachmentId'];
					if ( ! Marsos_Bridge_Apply_Assets::exists( (int) $row['attachmentId'] ) ) {
						$errors[] = array( 'code' => 'E_ASSET_MISSING', 'path' => 'assets/index.json', 'pointer' => '', 'message' => 'Attachment ' . (int) $row['attachmentId'] . ' does not exist.' );
					}
				}
			}
		}
		$ctx      = Marsos_Bridge_Validator::context( $ds, $assets );
		$seen_ids = array();
		$page_mid = array();
		foreach ( $docs as $path => $doc ) {
			list( $kind, $mid ) = Marsos_Bridge_Package::path_kind( $path );
			if ( 'page' === $kind ) {
				$page_mid[] = $mid;
				$issues     = Marsos_Bridge_Validator::validate_page( $doc, $path, $ctx );
				$merge( $issues );
				if ( empty( $issues ) ) {
					foreach ( Marsos_Bridge_Util::element_ids( $doc['elementorData'] ) as $eid ) {
						if ( isset( $seen_ids[ $eid ] ) ) {
							$errors[] = array( 'code' => 'E_SCHEMA', 'path' => $path, 'pointer' => '', 'message' => 'element id ' . $eid . ' is used twice in the package' );
						}
						$seen_ids[ $eid ] = true;
					}
					$used = array();
					self::media_ids( $doc['elementorData'], $used );
					foreach ( $used as $mid_att ) {
						if ( ! in_array( $mid_att, $att_ids, true ) ) {
							$errors[] = array( 'code' => 'E_ASSET_MISSING', 'path' => $path, 'pointer' => '', 'message' => 'media id ' . $mid_att . ' is not in assets/index.json' );
						}
					}
				}
			} elseif ( 'template' === $kind || 'navigation' === $kind ) {
				$warnings[] = array( 'code' => 'W_P1_SKIPPED', 'message' => $path . ' is not applied by this bridge version' );
			}
		}
		if ( isset( $docs['seo.json'] ) ) {
			$merge( Marsos_Bridge_Apply_Seo::validate( $docs['seo.json'], 'seo.json', $page_mid, $assets ) );
		}
		if ( isset( $docs['site-settings.json']['frontPage'] ) && is_string( $docs['site-settings.json']['frontPage'] ) && ! in_array( $docs['site-settings.json']['frontPage'], $page_mid, true ) ) {
			$errors[] = array( 'code' => 'E_SCHEMA', 'path' => 'site-settings.json', 'pointer' => '/frontPage', 'message' => 'frontPage is not a page in the package' );
		}
		return array( $errors, $warnings );
	}

	/** @return array drift entries for pages and the kit named in the package. */
	public static function drift( $docs ) {
		$out = array();
		foreach ( $docs as $path => $doc ) {
			list( $kind, $mid ) = Marsos_Bridge_Package::path_kind( $path );
			if ( 'page' !== $kind ) {
				continue;
			}
			$p = Marsos_Bridge_Apply_Pages::find( $mid );
			if ( ! $p ) {
				continue;
			}
			$pushed = (string) get_post_meta( $p->ID, '_marsos_pushed_sha256', true );
			if ( '' !== $pushed && $pushed !== Marsos_Bridge_Apply_Pages::current_hash( $p->ID ) ) {
				$out[] = array( 'marsosPageId' => $mid, 'wpId' => (int) $p->ID );
			}
		}
		if ( isset( $docs['design-system.json'] ) ) {
			$kit_id = Marsos_Bridge_Apply_Kit::kit_id();
			$pushed = $kit_id ? (string) get_post_meta( $kit_id, '_marsos_pushed_sha256', true ) : '';
			if ( '' !== $pushed && $pushed !== Marsos_Bridge_Apply_Kit::current_hash() ) {
				$out[] = array( 'kit' => true, 'wpId' => $kit_id );
			}
		}
		return $out;
	}

	private static function plan( $docs ) {
		$create = 0;
		$update = 0;
		$ids    = array();
		foreach ( $docs as $path => $doc ) {
			list( $kind, $mid ) = Marsos_Bridge_Package::path_kind( $path );
			if ( 'page' === $kind ) {
				$ids[] = $mid;
				if ( Marsos_Bridge_Apply_Pages::find( $mid ) ) {
					++$update;
				} else {
					++$create;
				}
			}
		}
		$unpublish = 0;
		if ( ! empty( $docs['site-settings.json']['unpublishMissing'] ) ) {
			foreach ( Marsos_Bridge_Apply_Pages::all_managed() as $p ) {
				if ( ! in_array( (string) get_post_meta( $p->ID, '_marsos_page_id', true ), $ids, true ) && 'draft' !== $p->post_status ) {
					++$unpublish;
				}
			}
		}
		$kit = isset( $docs['design-system.json'] ) && ! empty( Marsos_Bridge_Validator::kit_settings( $docs['design-system.json'] ) );
		return array(
			'create'    => $create,
			'update'    => $update,
			'unpublish' => $unpublish,
			'menus'     => 0,
			'kit'       => $kit,
			'steps'     => $create + $update + ( $kit ? 1 : 0 ) + 3,
		);
	}

	/* =====================================================================
	 * POST /validate-package
	 * ===================================================================== */

	public static function validate_package( $body ) {
		$errors   = array();
		$warnings = array();
		$manifest = isset( $body['manifest'] ) ? $body['manifest'] : null;
		foreach ( Marsos_Bridge_Package::check_manifest( $manifest ) as $i ) {
			$errors[] = $i;
		}
		$docs = array();
		if ( isset( $body['files'] ) && is_array( $body['files'] ) ) {
			foreach ( $body['files'] as $path => $doc ) {
				list( $kind, ) = Marsos_Bridge_Package::path_kind( $path );
				if ( null === $kind ) {
					$errors[] = array( 'code' => 'E_SCHEMA', 'path' => (string) $path, 'message' => 'path is not allowed' );
				} elseif ( 'design' !== $kind && is_array( $doc ) ) {
					$docs[ $path ] = $doc;
				}
			}
			list( $e, $w ) = self::check_docs( $docs );
			$errors        = array_merge( $errors, $e );
			$warnings      = array_merge( $warnings, $w );
		}
		$present = array();
		$missing = array();
		if ( isset( $body['assets'] ) && is_array( $body['assets'] ) ) {
			foreach ( $body['assets'] as $row ) {
				if ( ! is_array( $row ) || null === Marsos_Bridge_Util::hex( isset( $row['sha256'] ) ? $row['sha256'] : null ) ) {
					continue;
				}
				$hex   = Marsos_Bridge_Util::hex( $row['sha256'] );
				$found = 0;
				if ( ! empty( $row['attachmentId'] ) && Marsos_Bridge_Apply_Assets::exists( (int) $row['attachmentId'] ) && Marsos_Bridge_Apply_Assets::original_hash( (int) $row['attachmentId'] ) === $hex ) {
					$found = (int) $row['attachmentId'];
				}
				if ( ! $found ) {
					$q = get_posts(
						array(
							'post_type'        => 'attachment',
							'post_status'      => 'any',
							'meta_key'         => '_marsos_asset_sha256', // phpcs:ignore WordPress.DB.SlowDBQuery
							'meta_value'       => 'sha256:' . $hex, // phpcs:ignore WordPress.DB.SlowDBQuery
							'numberposts'      => 1,
							'suppress_filters' => true,
						)
					);
					if ( ! empty( $q ) ) {
						$found = (int) $q[0]->ID;
					}
				}
				if ( $found ) {
					$present[] = array( 'sha256' => 'sha256:' . $hex, 'attachmentId' => $found );
				} else {
					$missing[] = 'sha256:' . $hex;
				}
			}
		}
		if ( ! Marsos_Bridge_Capabilities::elementor_supported() ) {
			$errors[] = array( 'code' => 'E_CAP_ELEMENTOR', 'path' => '', 'message' => 'Elementor is missing or older than ' . Marsos_Bridge_Capabilities::ELEMENTOR_FLOOR );
		}
		if ( ! Marsos_Bridge_Capabilities::plugin_active( 'wordpress-seo/wp-seo.php' ) ) {
			$warnings[] = array( 'code' => 'W_CAP_YOAST', 'message' => 'Yoast SEO is not active. SEO fields are stored and take effect once Yoast is activated.' );
		}
		return array(
			'ok'       => empty( $errors ),
			'errors'   => $errors,
			'warnings' => $warnings,
			'assets'   => array( 'present' => $present, 'missing' => $missing ),
			'drift'    => self::drift( $docs ),
			'plan'     => self::plan( $docs ),
		);
	}

	/* =====================================================================
	 * POST /import
	 * ===================================================================== */

	/** @return array array(status, data) */
	public static function dispatch( $body ) {
		$action = isset( $body['action'] ) && is_string( $body['action'] ) ? $body['action'] : '';
		if ( 'begin' === $action ) {
			return self::begin( $body );
		}
		if ( ! in_array( $action, array( 'part', 'commit', 'step', 'cancel' ), true ) ) {
			throw new Marsos_Bridge_Error( 'E_SCHEMA', 'action must be begin, part, commit, step or cancel', 422 );
		}
		if ( ! isset( $body['jobId'] ) || ! is_string( $body['jobId'] ) || ! preg_match( '/^[a-f0-9]{32}$/', $body['jobId'] ) ) {
			throw new Marsos_Bridge_Error( 'E_SCHEMA', 'jobId must be 32 hex characters', 422 );
		}
		$job = Marsos_Bridge_Jobs::load( $body['jobId'] );
		if ( 'import' !== $job['kind'] ) {
			throw new Marsos_Bridge_Error( 'E_JOB_STATE', 'Not an import job.', 409 );
		}
		if ( 'part' === $action ) {
			return self::part( $job, $body );
		}
		if ( 'commit' === $action ) {
			return self::commit( $job );
		}
		if ( 'step' === $action ) {
			return self::step_action( $job );
		}
		return self::cancel( $job );
	}

	private static function begin( $body ) {
		if ( ! Marsos_Bridge_Capabilities::elementor_supported() ) {
			throw new Marsos_Bridge_Error( 'E_CAP_ELEMENTOR', 'Elementor is missing or older than ' . Marsos_Bridge_Capabilities::ELEMENTOR_FLOOR, 422 );
		}
		$mode = isset( $body['mode'] ) ? $body['mode'] : '';
		if ( ! in_array( $mode, array( 'preview', 'final' ), true ) ) {
			throw new Marsos_Bridge_Error( 'E_SCHEMA', 'mode must be preview or final', 422 );
		}
		$manifest = isset( $body['manifest'] ) ? $body['manifest'] : null;
		$issues   = Marsos_Bridge_Package::check_manifest( $manifest );
		if ( ! empty( $issues ) ) {
			throw new Marsos_Bridge_Error( 'E_SCHEMA', $issues[0]['message'], 422, array( 'issues' => array_slice( $issues, 0, 20 ) ) );
		}
		if ( 'preview' === $mode && '0' !== (string) get_option( 'blog_public', '1' ) ) {
			throw new Marsos_Bridge_Error( 'E_PREVIEW_PUBLIC', 'Preview mode needs a site that search engines are asked not to index.', 422 );
		}
		$lock = Marsos_Bridge_Jobs::current_lock();
		if ( null !== $lock ) {
			throw new Marsos_Bridge_Error( 'E_JOB_ACTIVE', 'Another import or rollback is active.', 409, array( 'jobId' => $lock['jobId'] ) );
		}
		Marsos_Bridge_Jobs::prune();
		$job = Marsos_Bridge_Jobs::create( 'import', $mode, $manifest, ! empty( $body['force'] ) );
		Marsos_Bridge_Jobs::acquire_lock( $job['jobId'], 'import' );
		$expect = array();
		foreach ( $manifest['files'] as $f ) {
			$expect[] = $f['path'];
		}
		$limits = Marsos_Bridge_Capabilities::limits();
		return array(
			201,
			array(
				'jobId'        => $job['jobId'],
				'state'        => 'receiving',
				'maxPartBytes' => $limits['maxPartBytes'],
				'expect'       => $expect,
			),
		);
	}

	private static function need_state( $job, $states ) {
		if ( ! in_array( $job['state'], $states, true ) ) {
			throw new Marsos_Bridge_Error( 'E_JOB_STATE', 'Job is in state ' . $job['state'] . '.', 409, array( 'state' => $job['state'] ) );
		}
	}

	private static function part( $job, $body ) {
		self::need_state( $job, array( 'receiving' ) );
		$st = Marsos_Bridge_Package::receive_part( $job, $body );
		Marsos_Bridge_Jobs::renew_lock( $job );
		return array( 200, $st );
	}

	private static function commit( $job ) {
		if ( 'receiving' !== $job['state'] ) {
			self::need_state( $job, array( 'validating', 'snapshotting', 'applying', 'verifying', 'done' ) );
			return array( 202, array( 'state' => $job['state'] ) );
		}
		$st = Marsos_Bridge_Package::status( $job );
		if ( ! empty( $st['missing'] ) ) {
			throw new Marsos_Bridge_Error( 'E_PACKAGE_INCOMPLETE', 'Some files have not arrived.', 422, array( 'missing' => $st['missing'] ) );
		}
		$job['state'] = 'validating';
		Marsos_Bridge_Jobs::log( $job, 'committed' );
		Marsos_Bridge_Jobs::renew_lock( $job );
		Marsos_Bridge_Jobs::save( $job );
		return array( 202, array( 'state' => 'validating' ) );
	}

	private static function cancel( $job ) {
		if ( Marsos_Bridge_Jobs::is_terminal( $job['state'] ) ) {
			throw new Marsos_Bridge_Error( 'E_JOB_STATE', 'Job already ended.', 409, array( 'state' => $job['state'] ) );
		}
		if ( in_array( $job['state'], array( 'applying', 'verifying' ), true ) ) {
			$job['state']      = 'rolling_back';
			$job['finalState'] = 'cancelled';
			Marsos_Bridge_Jobs::log( $job, 'cancel requested: rolling back' );
		} else {
			$job['state']      = 'cancelled';
			$job['finishedAt'] = Marsos_Bridge_Util::now();
			Marsos_Bridge_Jobs::release_lock( $job['jobId'] );
		}
		Marsos_Bridge_Jobs::save( $job );
		return array( 202, array( 'state' => $job['state'] ) );
	}

	public static function get( $job_id ) {
		return Marsos_Bridge_Jobs::view( Marsos_Bridge_Jobs::load( $job_id ) );
	}

	/* =====================================================================
	 * Step engine
	 * ===================================================================== */

	private static function step_action( $job ) {
		self::need_state( $job, Marsos_Bridge_Jobs::STEP_STATES );
		$start  = microtime( true );
		$limits = Marsos_Bridge_Capabilities::limits();
		$budget = $limits['stepBudgetMs'] / 1000;
		Marsos_Bridge_Jobs::renew_lock( $job );

		while ( true ) {
			try {
				switch ( $job['state'] ) {
					case 'validating':
						self::do_validate( $job );
						$job['state'] = 'snapshotting';
						break;
					case 'snapshotting':
						self::do_snapshot( $job );
						$job['state'] = 'applying';
						break;
					case 'applying':
						if ( $job['cursor'] >= count( $job['units'] ) ) {
							$job['state'] = 'verifying';
						} else {
							$unit = $job['units'][ $job['cursor'] ];
							self::run_unit( $job, $unit );
							Marsos_Bridge_Jobs::log( $job, 'applied ' . $unit );
							++$job['cursor'];
						}
						break;
					case 'verifying':
						Marsos_Bridge_Verify::run( $job );
						$job['state']      = 'done';
						$job['finishedAt'] = Marsos_Bridge_Util::now();
						Marsos_Bridge_Jobs::log( $job, 'verified, done' );
						Marsos_Bridge_Jobs::release_lock( $job['jobId'] );
						break;
					case 'rolling_back':
						Marsos_Bridge_Rollback::run( $job );
						$job['state']      = $job['finalState'] ? $job['finalState'] : 'rolled_back';
						$job['finishedAt'] = Marsos_Bridge_Util::now();
						Marsos_Bridge_Jobs::log( $job, 'rolled back' );
						Marsos_Bridge_Jobs::release_lock( $job['jobId'] );
						break;
				}
			} catch ( Throwable $t ) {
				self::fail( $job, $t );
			}
			Marsos_Bridge_Jobs::save( $job );
			if ( Marsos_Bridge_Jobs::is_terminal( $job['state'] ) || ( microtime( true ) - $start ) > $budget ) {
				break;
			}
			Marsos_Bridge_Jobs::renew_lock( $job );
		}

		$progress = Marsos_Bridge_Jobs::progress( $job );
		return array(
			200,
			array(
				'state'     => $job['state'],
				'progress'  => array( 'done' => $progress['done'], 'total' => $progress['total'] ),
				'unit'      => $progress['unit'],
				'elapsedMs' => (int) round( ( microtime( true ) - $start ) * 1000 ),
				'error'     => $job['error'],
			)
		);
	}

	private static function fail( &$job, $t ) {
		if ( $t instanceof Marsos_Bridge_Error ) {
			$err = array( 'code' => $t->err_code, 'message' => $t->getMessage(), 'details' => empty( $t->details ) ? new stdClass() : $t->details );
		} else {
			Marsos_Bridge_Jobs::log( $job, 'internal error: ' . get_class( $t ) . ' ' . substr( $t->getMessage(), 0, 300 ) . ' @' . basename( $t->getFile() ) . ':' . $t->getLine() );
			$err = array( 'code' => 'E_INTERNAL', 'message' => 'Unexpected error; see the job log.', 'details' => new stdClass() );
		}
		Marsos_Bridge_Jobs::log( $job, 'error ' . $err['code'] . ': ' . $err['message'] );
		if ( 'rolling_back' === $job['state'] ) {
			$job['rollbackError'] = $err;
			$job['state']         = 'failed';
			$job['finishedAt']    = Marsos_Bridge_Util::now();
			Marsos_Bridge_Jobs::release_lock( $job['jobId'] );
		} elseif ( in_array( $job['state'], array( 'applying', 'verifying' ), true ) ) {
			$job['error'] = $err;
			$job['state'] = 'rolling_back';
		} else {
			$job['error']      = $err;
			$job['state']      = 'failed';
			$job['finishedAt'] = Marsos_Bridge_Util::now();
			Marsos_Bridge_Jobs::release_lock( $job['jobId'] );
		}
	}

	private static function docs( $job ) {
		$docs = array();
		foreach ( $job['manifest']['files'] as $f ) {
			list( $kind, ) = Marsos_Bridge_Package::path_kind( $f['path'] );
			$content       = Marsos_Bridge_Package::file( $job, $f['path'] );
			if ( 'design' === $kind ) {
				if ( strlen( $content ) > 262144 ) {
					throw new Marsos_Bridge_Error( 'E_SCHEMA', 'DESIGN.md is larger than 256 KiB', 422, array( 'path' => $f['path'] ) );
				}
				continue;
			}
			$d = self::parse( $content );
			if ( null === $d ) {
				throw new Marsos_Bridge_Error( 'E_SCHEMA', 'Not valid JSON: ' . $f['path'], 422, array( 'path' => $f['path'] ) );
			}
			$docs[ $f['path'] ] = $d;
		}
		return $docs;
	}

	private static function do_validate( &$job ) {
		$docs = self::docs( $job );
		list( $errors, $warnings ) = self::check_docs( $docs );
		if ( ! empty( $errors ) ) {
			throw new Marsos_Bridge_Error( $errors[0]['code'], $errors[0]['message'], 422, array( 'issues' => array_slice( $errors, 0, 20 ) ) );
		}
		foreach ( $warnings as $w ) {
			$job['report']['warnings'][] = $w;
		}
		if ( 'final' === $job['mode'] && ! $job['force'] ) {
			$drift = self::drift( $docs );
			if ( ! empty( $drift ) ) {
				throw new Marsos_Bridge_Error( 'E_DRIFT', 'The site changed since the last push.', 409, array( 'drift' => $drift ) );
			}
		}
		Marsos_Bridge_Jobs::log( $job, 'validated ' . count( $docs ) . ' files' );
	}

	private static function do_snapshot( &$job ) {
		$units  = array();
		$ds     = Marsos_Bridge_Package::json_file( $job, 'design-system.json' );
		$ss     = Marsos_Bridge_Package::json_file( $job, 'site-settings.json' );
		$assets = Marsos_Bridge_Package::json_file( $job, 'assets/index.json' );
		$mids   = array();
		foreach ( Marsos_Bridge_Package::paths_of( $job, 'page' ) as $path ) {
			list( , $mid ) = Marsos_Bridge_Package::path_kind( $path );
			$mids[]        = $mid;
			$p             = Marsos_Bridge_Apply_Pages::find( $mid );
			if ( $p ) {
				Marsos_Bridge_Snapshot::post( $job, (int) $p->ID );
			} else {
				Marsos_Bridge_Snapshot::new_page( $job, $mid );
			}
		}
		if ( ! empty( $assets ) ) {
			foreach ( $assets as $row ) {
				Marsos_Bridge_Snapshot::attachment( $job, (int) $row['attachmentId'] );
			}
			$units[] = 'assets';
		}
		$kit_delta = Marsos_Bridge_Validator::kit_settings( $ds );
		if ( ! empty( $kit_delta ) ) {
			Marsos_Bridge_Snapshot::kit( $job, Marsos_Bridge_Apply_Kit::kit_id() );
			Marsos_Bridge_Snapshot::options( $job );
			$units[] = 'kit';
		}
		foreach ( $mids as $mid ) {
			$units[] = 'page:' . $mid;
		}
		if ( ! empty( $ss['unpublishMissing'] ) ) {
			foreach ( Marsos_Bridge_Apply_Pages::all_managed() as $p ) {
				if ( ! in_array( (string) get_post_meta( $p->ID, '_marsos_page_id', true ), $mids, true ) && 'draft' !== $p->post_status ) {
					Marsos_Bridge_Snapshot::post( $job, (int) $p->ID );
				}
			}
			$units[] = 'unpublish';
		}
		if ( ! empty( $ss['frontPage'] ) ) {
			if ( empty( $kit_delta ) ) {
				Marsos_Bridge_Snapshot::options( $job );
			}
			$units[] = 'frontpage';
		}
		$seo = Marsos_Bridge_Package::json_file( $job, 'seo.json' );
		if ( ! empty( $seo['pages'] ) ) {
			$units[] = 'seo';
		}
		$units[]      = 'css';
		$job['units'] = $units;
		Marsos_Bridge_Jobs::log( $job, 'snapshotted ' . count( $job['snapKeys'] ) . ' objects, ' . count( $units ) . ' units' );
	}

	private static function run_unit( &$job, $unit ) {
		if ( 'assets' === $unit ) {
			Marsos_Bridge_Apply_Assets::apply( $job, Marsos_Bridge_Package::json_file( $job, 'assets/index.json' ) );
		} elseif ( 'kit' === $unit ) {
			Marsos_Bridge_Apply_Kit::apply( $job, Marsos_Bridge_Validator::kit_settings( Marsos_Bridge_Package::json_file( $job, 'design-system.json' ) ) );
		} elseif ( 0 === strpos( $unit, 'page:' ) ) {
			$mid = substr( $unit, 5 );
			Marsos_Bridge_Apply_Pages::apply_page( $job, $mid, Marsos_Bridge_Package::json_file( $job, 'pages/' . $mid . '.json' ) );
		} elseif ( 'unpublish' === $unit ) {
			$mids = array();
			foreach ( Marsos_Bridge_Package::paths_of( $job, 'page' ) as $path ) {
				list( , $mid ) = Marsos_Bridge_Package::path_kind( $path );
				$mids[]        = $mid;
			}
			Marsos_Bridge_Apply_Pages::unpublish( $job, $mids );
		} elseif ( 'frontpage' === $unit ) {
			$ss  = Marsos_Bridge_Package::json_file( $job, 'site-settings.json' );
			$mid = (string) $ss['frontPage'];
			if ( ! isset( $job['touched']['pages'][ $mid ] ) ) {
				throw new Marsos_Bridge_Error( 'E_INTERNAL', 'Front page was not applied.', 500 );
			}
			$wp_id = (int) $job['touched']['pages'][ $mid ]['wpId'];
			Marsos_Bridge_Apply_Options::set_front_page( $wp_id );
			$job['touched']['frontPage'] = $wp_id;
		} elseif ( 'seo' === $unit ) {
			Marsos_Bridge_Apply_Seo::apply( $job, Marsos_Bridge_Package::json_file( $job, 'seo.json' ), Marsos_Bridge_Package::json_file( $job, 'assets/index.json' ) );
		} elseif ( 'css' === $unit ) {
			Marsos_Bridge_Apply_Pages::regenerate_css( $job );
		} else {
			throw new Marsos_Bridge_Error( 'E_INTERNAL', 'Unknown unit.', 500 );
		}
	}
}
