<?php
/**
 * Read-back verification (BRIDGE_API section 6.4).
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Verify {

	private static function globals_in( $node, &$out ) {
		if ( ! is_array( $node ) ) {
			return;
		}
		foreach ( $node as $k => $v ) {
			if ( '__globals__' === $k && is_array( $v ) ) {
				foreach ( $v as $ref ) {
					if ( is_string( $ref ) && preg_match( '#^globals/(colors|typography)\?id=(.+)$#', $ref, $m ) ) {
						$out[] = array( $m[1], $m[2] );
					}
				}
			} else {
				self::globals_in( $v, $out );
			}
		}
	}

	/** @throws Marsos_Bridge_Error */
	public static function run( &$job ) {
		$pending_hashes = array();
		$stored_globals = Marsos_Bridge_Apply_Kit::stored_global_ids();
		$pages          = isset( $job['touched']['pages'] ) ? $job['touched']['pages'] : array();

		foreach ( $pages as $mid => $row ) {
			$id   = (int) $row['wpId'];
			$page = Marsos_Bridge_Package::json_file( $job, 'pages/' . $mid . '.json' );
			$data = Marsos_Bridge_Apply_Pages::stored_data( $id );

			// WordPress may rename the slug when another post already owns it, or ignore a status change.
			$post = get_post( $id );
			if ( ! $post || strtolower( (string) $post->post_name ) !== strtolower( (string) $page['slug'] ) || $post->post_status !== $page['status'] ) {
				throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'Page ' . $mid . ' was stored with a different slug or status (slug taken by another post?).', 422, array( 'marsosPageId' => $mid, 'pointer' => '/slug', 'stored' => $post ? $post->post_name : null ) );
			}
			$want_ids = Marsos_Bridge_Util::element_ids( $page['elementorData'] );
			$have_ids = Marsos_Bridge_Util::element_ids( $data );
			$missing  = array_values( array_diff( $want_ids, $have_ids ) );
			if ( ! empty( $missing ) ) {
				throw new Marsos_Bridge_Error( 'E_ELEMENT_DROPPED', 'Elementor dropped elements when saving page ' . $mid . '.', 422, array( 'marsosPageId' => $mid, 'missing' => array_slice( $missing, 0, 20 ) ) );
			}
			$diff = Marsos_Bridge_Util::subset_diff( $page['elementorData'], $data, '' );
			if ( null !== $diff ) {
				throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'Stored content of page ' . $mid . ' differs from the package.', 422, array( 'marsosPageId' => $mid, 'pointer' => $diff ) );
			}
			$settings = isset( $page['pageSettings'] ) && is_array( $page['pageSettings'] ) ? $page['pageSettings'] : array();
			$sdiff    = Marsos_Bridge_Util::subset_diff( $settings, Marsos_Bridge_Apply_Pages::stored_settings( $id ), '/pageSettings' );
			if ( null !== $sdiff ) {
				throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'Stored page settings of ' . $mid . ' differ from the package.', 422, array( 'marsosPageId' => $mid, 'pointer' => $sdiff ) );
			}
			if ( (string) get_post_meta( $id, '_wp_page_template', true ) !== (string) $page['template'] ) {
				throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'Page template of ' . $mid . ' was not applied.', 422, array( 'marsosPageId' => $mid, 'pointer' => '/template' ) );
			}
			$used = array();
			self::globals_in( $data, $used );
			foreach ( $used as $g ) {
				if ( ! in_array( $g[1], $stored_globals[ $g[0] ], true ) ) {
					throw new Marsos_Bridge_Error( 'E_GLOBAL_MISSING', 'Global ' . $g[1] . ' used by page ' . $mid . ' is not in the kit.', 422, array( 'marsosPageId' => $mid, 'global' => $g[1] ) );
				}
				// Stored is not enough: Elementor drops the CSS rule when its own lookup cannot see the global.
				if ( ! Marsos_Bridge_Apply_Kit::global_resolves( $g[0], $g[1] ) ) {
					throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'Elementor could not resolve global ' . $g[1] . ' while building the stylesheet of page ' . $mid . '.', 422, array( 'marsosPageId' => $mid, 'global' => $g[1], 'pointer' => '/css/globals' ) );
				}
			}
			$css = get_post_meta( $id, '_elementor_css', true );
			if ( ! is_array( $css ) || ! isset( $css['status'] ) || 'empty' === $css['status'] ) {
				throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'No CSS was generated for page ' . $mid . '.', 422, array( 'marsosPageId' => $mid, 'pointer' => '/css' ) );
			}
			if ( ! Marsos_Bridge_Apply_Pages::css_readable( $id ) ) {
				throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'The stylesheet of page ' . $mid . ' could not be written.', 422, array( 'marsosPageId' => $mid, 'pointer' => '/css' ) );
			}
			$hash                = Marsos_Bridge_Apply_Pages::current_hash( $id );
			$pending_hashes[]    = array( $id, $hash, $mid );
			$job['report']['pages'][] = array(
				'marsosPageId'   => $mid,
				'wpId'           => $id,
				'action'         => $row['action'],
				'url'            => get_permalink( $id ),
				'readBackSha256' => $hash,
				'elementIds'     => count( $have_ids ),
				'css'            => (string) $css['status'],
				'templateType'   => (string) get_post_meta( $id, '_elementor_template_type', true ),
			);
		}

		// Pages take their colours and fonts from the kit stylesheet, so it must exist whenever pages were written.
		$kit_id = Marsos_Bridge_Apply_Kit::kit_id();
		if ( $kit_id && ( ! empty( $pages ) || ! empty( $job['touched']['kit'] ) ) && ! Marsos_Bridge_Apply_Pages::css_readable( $kit_id ) ) {
			throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'The site kit stylesheet could not be written.', 422, array( 'pointer' => '/kit/css' ) );
		}

		$kit_hash = null;
		if ( ! empty( $job['touched']['kit'] ) ) {
			$ds    = Marsos_Bridge_Package::json_file( $job, 'design-system.json' );
			$delta = Marsos_Bridge_Validator::kit_settings( $ds );
			$err   = Marsos_Bridge_Apply_Kit::verify( $delta );
			if ( null !== $err ) {
				throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'Stored kit differs from the merge result.', 422, array( 'pointer' => $err ) );
			}
			$kit_hash = Marsos_Bridge_Apply_Kit::current_hash();
		}

		if ( ! empty( $job['touched']['frontPage'] ) && ! Marsos_Bridge_Apply_Options::verify_front_page( $job['touched']['frontPage'] ) ) {
			throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'Front page option was not applied.', 422, array( 'pointer' => '/frontPage' ) );
		}

		if ( ! empty( $job['touched']['seo'] ) ) {
			$bad = Marsos_Bridge_Apply_Seo::verify( $job, Marsos_Bridge_Package::json_file( $job, 'seo.json' ), Marsos_Bridge_Package::json_file( $job, 'assets/index.json' ) );
			if ( null !== $bad ) {
				throw new Marsos_Bridge_Error( 'E_VERIFY_FAILED', 'SEO field ' . $bad[1] . ' of page ' . $bad[0] . ' was not stored as sent.', 422, array( 'marsosPageId' => $bad[0], 'pointer' => '/seo/' . $bad[1] ) );
			}
		}

		// Everything checked: write the drift baselines.
		foreach ( $pending_hashes as $p ) {
			update_post_meta( $p[0], '_marsos_pushed_sha256', $p[1] );
			Marsos_Bridge_Plugin::remember_managed( (string) $p[2], (int) $p[0] );
			Marsos_Bridge_Snapshot::mark_hash_after( $job, 'post:' . $p[0], $p[1] );
			Marsos_Bridge_Snapshot::mark_hash_after( $job, 'post:new:' . $p[2], $p[1] );
		}
		if ( null !== $kit_hash ) {
			update_post_meta( (int) $job['touched']['kit'], '_marsos_pushed_sha256', $kit_hash );
		}
		foreach ( Marsos_Bridge_Capabilities::collect_cache_plugins() as $slug ) {
			$job['report']['warnings'][] = array( 'code' => 'W_CACHE_PLUGIN', 'message' => $slug . ' is active; purge its cache.' );
		}
	}
}
