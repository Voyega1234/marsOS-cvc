<?php
/**
 * POST /disconnect: remove everything the plugin stored, keep the site, deactivate the plugin.
 * Pages, Elementor data, the kit, Yoast values and media are never touched.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Disconnect {

	const BOOKKEEPING_POST_META = array( '_marsos_page_id', '_marsos_pushed_sha256', '_marsos_last_job', '_marsos_asset_sha256' );

	/**
	 * @param array $body Decoded request body: confirm, removeBookkeepingMeta (bool, default false).
	 * @return array array(status, data)
	 * @throws Marsos_Bridge_Error
	 */
	public static function run( $body ) {
		if ( ! isset( $body['confirm'] ) || 'DISCONNECT' !== $body['confirm'] ) {
			throw new Marsos_Bridge_Error( 'E_CONFIRM', 'Send {"confirm":"DISCONNECT"} to disconnect.', 400 );
		}
		$remove_meta = false;
		if ( array_key_exists( 'removeBookkeepingMeta', $body ) ) {
			if ( ! is_bool( $body['removeBookkeepingMeta'] ) ) {
				throw new Marsos_Bridge_Error( 'E_SCHEMA', 'removeBookkeepingMeta must be true or false.', 422 );
			}
			$remove_meta = $body['removeBookkeepingMeta'];
		}
		if ( ! current_user_can( 'activate_plugins' ) ) {
			throw new Marsos_Bridge_Error( 'E_FORBIDDEN', 'Disconnecting needs the activate_plugins capability.', 403 );
		}
		$lock = Marsos_Bridge_Jobs::current_lock();
		if ( null !== $lock ) {
			throw new Marsos_Bridge_Error( 'E_JOB_ACTIVE', 'An import or rollback is active.', 409, array( 'jobId' => $lock['jobId'] ) );
		}
		require_once ABSPATH . 'wp-admin/includes/plugin.php';
		$basename = plugin_basename( MARSOS_BRIDGE_FILE );
		if ( is_multisite() && is_plugin_active_for_network( $basename ) ) {
			throw new Marsos_Bridge_Error( 'E_NETWORK_ACTIVE', 'The plugin is network-activated; deactivate it from the network admin.', 409 );
		}

		$s       = Marsos_Bridge_Plugin::settings();
		$uuid    = '' !== (string) $s['pinAppPasswordUuid'] ? (string) $s['pinAppPasswordUuid'] : ( isset( Marsos_Bridge_Auth::$ctx['uuid'] ) ? Marsos_Bridge_Auth::$ctx['uuid'] : '' );
		$user_id = (int) $s['pinUserId'] > 0 ? (int) $s['pinUserId'] : ( isset( Marsos_Bridge_Auth::$ctx['userId'] ) ? (int) Marsos_Bridge_Auth::$ctx['userId'] : 0 );

		// 1. Job posts with their snapshots and staged package parts.
		$jobs  = 0;
		$snaps = 0;
		$parts = 0;
		$ids   = get_posts(
			array(
				'post_type'        => Marsos_Bridge_Plugin::CPT,
				'post_status'      => 'any',
				'numberposts'      => -1,
				'fields'           => 'ids',
				'suppress_filters' => true,
			)
		);
		foreach ( $ids as $id ) {
			foreach ( array_keys( (array) get_post_meta( (int) $id ) ) as $k ) {
				if ( 0 === strpos( $k, '_marsos_snap_' ) ) {
					++$snaps;
				} elseif ( 0 === strpos( $k, '_marsos_part_' ) ) {
					++$parts;
				}
			}
			wp_delete_post( (int) $id, true );
			++$jobs;
		}

		// 2. Optional: identity and drift bookkeeping on pages, attachments and menus.
		$managed_pages = count( Marsos_Bridge_Apply_Pages::all_managed() );
		$meta_report   = array( 'requested' => $remove_meta, 'pages' => 0, 'attachments' => 0 );
		if ( $remove_meta ) {
			$meta_report['pages'] = $managed_pages;
			$att                  = get_posts(
				array(
					'post_type'        => 'attachment',
					'post_status'      => 'any',
					'meta_key'         => '_marsos_asset_sha256', // phpcs:ignore WordPress.DB.SlowDBQuery
					'numberposts'      => 500,
					'fields'           => 'ids',
					'suppress_filters' => true,
				)
			);
			$meta_report['attachments'] = count( $att );
			foreach ( self::BOOKKEEPING_POST_META as $k ) {
				delete_post_meta_by_key( $k );
			}
			delete_metadata( 'term', 0, '_marsos_menu_key', '', true );
		}

		// 3. Transients, then the plugin's options.
		$transients = count( $s['keys'] );
		Marsos_Bridge_Plugin::purge_transients();
		$options = array();
		foreach ( array( Marsos_Bridge_Plugin::OPT, Marsos_Bridge_Plugin::LOCK_OPT ) as $name ) {
			if ( false !== get_option( $name, false ) ) {
				delete_option( $name );
				$options[] = $name;
			}
		}

		// 4. Deactivate. The plugin files stay: WordPress cannot safely delete a running plugin.
		deactivate_plugins( $basename );
		$deactivated = ! is_plugin_active( $basename );

		return array(
			200,
			array(
				'disconnected'       => true,
				'appPasswordUuid'    => $uuid,
				'userId'             => $user_id,
				'removed'            => array(
					'jobs'            => $jobs,
					'snapshots'       => $snaps,
					'stagedParts'     => $parts,
					'options'         => $options,
					'transients'      => $transients,
					'bookkeepingMeta' => $meta_report,
				),
				'kept'               => array(
					'managedPages'    => $managed_pages,
					'bookkeepingMeta' => ! $remove_meta,
				),
				'deactivated'        => $deactivated,
				'pluginFilesRemoved' => false,
				'next'               => 'The plugin is inactive, so every bridge route now answers 404. Delete the plugin in wp-admin when it is no longer needed, and revoke the application password (appPasswordUuid).',
			),
		);
	}
}
