<?php
/**
 * Minimal wp-admin page: connection state and "Reset connection" (cookie session + nonce, never REST).
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Admin {

	public static function init() {
		if ( is_admin() ) {
			add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
			add_action( 'admin_post_marsos_bridge_reset', array( __CLASS__, 'reset' ) );
		}
	}

	public static function menu() {
		add_management_page( 'MarsOS Bridge', 'MarsOS Bridge', 'manage_options', 'marsos-bridge', array( __CLASS__, 'page' ) );
	}

	public static function page() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		$s = Marsos_Bridge_Plugin::settings();
		echo '<div class="wrap"><h1>MarsOS Bridge</h1>';
		echo '<p>Version ' . esc_html( MARSOS_BRIDGE_VERSION ) . '. ';
		if ( (int) $s['pinUserId'] > 0 ) {
			echo 'Connected to user #' . (int) $s['pinUserId'] . ' since ' . esc_html( (string) $s['pinnedAt'] ) . '.';
		} else {
			echo 'Not connected.';
		}
		echo '</p>';
		echo '<form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '">';
		echo '<input type="hidden" name="action" value="marsos_bridge_reset" />';
		wp_nonce_field( 'marsos_bridge_reset' );
		submit_button( 'Reset connection', 'secondary' );
		echo '</form></div>';
	}

	public static function reset() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( 'Forbidden', '', array( 'response' => 403 ) );
		}
		check_admin_referer( 'marsos_bridge_reset' );
		$s                       = Marsos_Bridge_Plugin::settings();
		$s['pinUserId']          = 0;
		$s['pinAppPasswordUuid'] = '';
		$s['pinnedAt']           = '';
		Marsos_Bridge_Plugin::save_settings( $s );
		wp_safe_redirect( admin_url( 'tools.php?page=marsos-bridge' ) );
		exit;
	}
}
