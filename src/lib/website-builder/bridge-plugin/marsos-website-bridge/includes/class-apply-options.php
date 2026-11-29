<?php
/**
 * Unit 8: front page. Only show_on_front and page_on_front are written (allow-list).
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Apply_Options {

	public static function set_front_page( $wp_id ) {
		update_option( 'show_on_front', 'page' );
		update_option( 'page_on_front', (int) $wp_id );
	}

	public static function verify_front_page( $wp_id ) {
		return 'page' === get_option( 'show_on_front' ) && (int) get_option( 'page_on_front' ) === (int) $wp_id;
	}
}
