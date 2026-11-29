<?php
/**
 * Automatic rollback from snapshots (BRIDGE_API section 6.6).
 * Raw meta writes are correct here: they restore the exact previous bytes.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Rollback {

	/** @throws Marsos_Bridge_Error when any object could not be restored. */
	public static function run( &$job ) {
		$failed = array();
		$keys   = array_reverse( $job['snapKeys'] );
		$kit_touched = false;
		foreach ( $keys as $key ) {
			try {
				$snap = Marsos_Bridge_Snapshot::load( $job, $key );
				if ( empty( $snap ) ) {
					continue;
				}
				if ( 0 === strpos( $key, 'post:new:' ) ) {
					if ( ! empty( $snap['wpId'] ) ) {
						wp_trash_post( (int) $snap['wpId'] );
					}
					Marsos_Bridge_Plugin::forget_managed( substr( $key, 9 ) );
				} elseif ( 0 === strpos( $key, 'post:' ) ) {
					self::restore_post( (int) substr( $key, 5 ), $snap );
				} elseif ( 0 === strpos( $key, 'kit:' ) ) {
					self::restore_meta( (int) substr( $key, 4 ), $snap, array() );
					$kit_touched = true;
				} elseif ( 'options' === $key ) {
					self::restore_options( $snap );
				} elseif ( 0 === strpos( $key, 'attachment:' ) ) {
					self::restore_attachment( (int) substr( $key, 11 ), $snap );
				}
			} catch ( Throwable $t ) {
				$failed[] = $key;
				Marsos_Bridge_Jobs::log( $job, 'rollback failed for ' . $key );
			}
		}
		if ( $kit_touched ) {
			\Elementor\Plugin::$instance->files_manager->clear_cache();
			// Rebuild the kit stylesheet now so the global variables never vanish from the site.
			Marsos_Bridge_Apply_Kit::refresh_document();
			$kit_id = Marsos_Bridge_Apply_Kit::kit_id();
			if ( $kit_id ) {
				Marsos_Bridge_Apply_Pages::rebuild_css( $kit_id );
			}
		}
		if ( ! empty( $failed ) ) {
			throw new Marsos_Bridge_Error( 'E_INTERNAL', 'Rollback could not restore every object.', 500, array( 'objects' => $failed ) );
		}
	}

	/* =====================================================================
	 * POST /rollback: manual rollback of a finished import
	 * ===================================================================== */

	/** Snapshots older than this are treated as expired (the live site has moved on too far). */
	const SNAPSHOT_TTL = 2592000; // 30 days.

	/** True when the job changed the site (or may have), so it sits on top of the older import's result. */
	private static function applied_on_top( $job ) {
		if ( in_array( $job['state'], array( 'done', 'applying', 'verifying', 'rolling_back' ), true ) ) {
			return true;
		}
		return 'failed' === $job['state'] && ! empty( $job['rollbackError'] );
	}

	/** @return array drift entries: objects of the import edited in WordPress since it finished. */
	private static function edited_since( $job ) {
		$out = array();
		foreach ( $job['snapKeys'] as $key ) {
			if ( 0 === strpos( $key, 'post:new:' ) ) {
				$snap = Marsos_Bridge_Snapshot::load( $job, $key );
				$id   = ! empty( $snap['wpId'] ) ? (int) $snap['wpId'] : 0;
				$mid  = substr( $key, 9 );
			} elseif ( 0 === strpos( $key, 'post:' ) ) {
				$id  = (int) substr( $key, 5 );
				$mid = (string) get_post_meta( $id, '_marsos_page_id', true );
			} else {
				continue;
			}
			if ( $id <= 0 || ! get_post( $id ) ) {
				continue;
			}
			$pushed = (string) get_post_meta( $id, '_marsos_pushed_sha256', true );
			if ( '' !== $pushed && $pushed !== Marsos_Bridge_Apply_Pages::current_hash( $id ) ) {
				$out[] = array( 'marsosPageId' => $mid, 'wpId' => $id );
			}
		}
		if ( ! empty( $job['touched']['kit'] ) ) {
			$kit_id = (int) $job['touched']['kit'];
			$pushed = (string) get_post_meta( $kit_id, '_marsos_pushed_sha256', true );
			if ( '' !== $pushed && $pushed !== Marsos_Bridge_Apply_Kit::current_hash() ) {
				$out[] = array( 'kit' => true, 'wpId' => $kit_id );
			}
		}
		return $out;
	}

	private static function summary( $job ) {
		$pages   = array();
		$created = array();
		$kit     = false;
		$options = false;
		$atts    = 0;
		foreach ( $job['snapKeys'] as $key ) {
			if ( 0 === strpos( $key, 'post:new:' ) ) {
				$snap = Marsos_Bridge_Snapshot::load( $job, $key );
				if ( ! empty( $snap['wpId'] ) ) {
					$created[] = (int) $snap['wpId'];
				}
			} elseif ( 0 === strpos( $key, 'post:' ) ) {
				$pages[] = (int) substr( $key, 5 );
			} elseif ( 0 === strpos( $key, 'kit:' ) ) {
				$kit = true;
			} elseif ( 'options' === $key ) {
				$options = true;
			} elseif ( 0 === strpos( $key, 'attachment:' ) ) {
				++$atts;
			}
		}
		return array(
			'pages'               => $pages,
			'createdPagesTrashed' => $created,
			'kit'                 => $kit,
			'options'             => $options,
			'attachments'         => $atts,
		);
	}

	/**
	 * Rolls a finished import back to the snapshot taken before it. Idempotent: a job that was already
	 * rolled back on request answers the stored result again.
	 *
	 * @return array array(status, data)
	 * @throws Marsos_Bridge_Error
	 */
	public static function manual( $job_id, $force ) {
		$job = Marsos_Bridge_Jobs::load( $job_id );
		if ( 'import' !== $job['kind'] ) {
			throw new Marsos_Bridge_Error( 'E_JOB_STATE', 'Not an import job.', 409 );
		}
		if ( 'rolled_back' === $job['state'] && ! empty( $job['manualRollback'] ) && is_array( $job['manualRollback'] ) ) {
			return array( 200, $job['manualRollback'] );
		}
		if ( 'done' !== $job['state'] ) {
			throw new Marsos_Bridge_Error( 'E_JOB_STATE', 'Only an import in state done can be rolled back on request (this one is ' . $job['state'] . ').', 409, array( 'state' => $job['state'] ) );
		}
		foreach ( Marsos_Bridge_Jobs::all( 200 ) as $other ) {
			if ( $other['postId'] > $job['postId'] && self::applied_on_top( $other ) ) {
				throw new Marsos_Bridge_Error( 'E_ROLLBACK_SUPERSEDED', 'A newer import was applied on top of this one. Roll that one back first.', 409, array( 'newerJobId' => $other['jobId'], 'newerState' => $other['state'] ) );
			}
		}
		$finished = empty( $job['finishedAt'] ) ? 0 : (int) strtotime( (string) $job['finishedAt'] );
		if ( $finished > 0 && time() - $finished > self::SNAPSHOT_TTL ) {
			throw new Marsos_Bridge_Error( 'E_SNAPSHOT_EXPIRED', 'The snapshot of this import is older than 30 days.', 410 );
		}
		if ( empty( $job['snapKeys'] ) ) {
			throw new Marsos_Bridge_Error( 'E_SNAPSHOT_MISSING', 'This import has no snapshot to restore.', 410 );
		}
		foreach ( $job['snapKeys'] as $key ) {
			if ( empty( Marsos_Bridge_Snapshot::load( $job, $key ) ) ) {
				throw new Marsos_Bridge_Error( 'E_SNAPSHOT_MISSING', 'A snapshot row of this import is missing.', 410, array( 'object' => $key ) );
			}
		}
		if ( ! $force ) {
			$drift = self::edited_since( $job );
			if ( ! empty( $drift ) ) {
				throw new Marsos_Bridge_Error( 'E_ROLLBACK_DRIFT', 'The site was edited after this import. Send force:true to overwrite those edits.', 409, array( 'drift' => $drift ) );
			}
		}

		Marsos_Bridge_Jobs::acquire_lock( $job['jobId'], 'rollback' );
		try {
			self::run( $job );
		} catch ( Throwable $t ) {
			Marsos_Bridge_Jobs::save( $job );
			Marsos_Bridge_Jobs::release_lock( $job['jobId'] );
			throw $t;
		}
		$result                = array(
			'jobId'        => $job['jobId'],
			'state'        => 'rolled_back',
			'rolledBackAt' => Marsos_Bridge_Util::now(),
			'forced'       => (bool) $force,
			'restored'     => self::summary( $job ),
		);
		$job['state']          = 'rolled_back';
		$job['finalState']     = 'rolled_back';
		$job['manualRollback'] = $result;
		Marsos_Bridge_Jobs::log( $job, 'rolled back on request' );
		Marsos_Bridge_Jobs::save( $job );
		Marsos_Bridge_Jobs::release_lock( $job['jobId'] );
		return array( 200, $result );
	}

	private static function restore_meta( $id, $snap, $derived ) {
		if ( isset( $snap['meta'] ) && is_array( $snap['meta'] ) ) {
			foreach ( $snap['meta'] as $k => $v ) {
				update_post_meta( $id, $k, wp_slash( $v ) );
			}
		}
		if ( isset( $snap['absent'] ) && is_array( $snap['absent'] ) ) {
			foreach ( $snap['absent'] as $k ) {
				delete_post_meta( $id, $k );
			}
		}
		foreach ( $derived as $k ) {
			delete_post_meta( $id, $k );
		}
	}

	private static function restore_post( $id, $snap ) {
		if ( ! get_post( $id ) ) {
			return;
		}
		if ( isset( $snap['post'] ) && is_array( $snap['post'] ) ) {
			$fields       = $snap['post'];
			$fields['ID'] = $id;
			wp_update_post( wp_slash( $fields ) );
		}
		self::restore_meta( $id, $snap, Marsos_Bridge_Snapshot::DERIVED_META );
	}

	private static function restore_options( $snap ) {
		if ( isset( $snap['options'] ) && is_array( $snap['options'] ) ) {
			foreach ( $snap['options'] as $k => $v ) {
				update_option( $k, $v );
			}
		}
		if ( isset( $snap['absent'] ) && is_array( $snap['absent'] ) ) {
			foreach ( $snap['absent'] as $k ) {
				delete_option( $k );
			}
		}
		if ( array_key_exists( 'customLogo', $snap ) ) {
			if ( null === $snap['customLogo'] ) {
				remove_theme_mod( 'custom_logo' );
			} else {
				set_theme_mod( 'custom_logo', $snap['customLogo'] );
			}
		}
	}

	private static function restore_attachment( $id, $snap ) {
		if ( ! empty( $snap['altExists'] ) ) {
			update_post_meta( $id, '_wp_attachment_image_alt', wp_slash( (string) $snap['alt'] ) );
		} else {
			delete_post_meta( $id, '_wp_attachment_image_alt' );
		}
		if ( ! empty( $snap['shaExists'] ) ) {
			update_post_meta( $id, '_marsos_asset_sha256', wp_slash( (string) $snap['sha'] ) );
		} else {
			delete_post_meta( $id, '_marsos_asset_sha256' );
		}
	}
}
