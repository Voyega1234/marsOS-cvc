<?php
/**
 * Bootstrap: CPT, REST hooks, activation, deactivation, settings store.
 * No front-end hooks.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Plugin {

	const OPT      = 'marsos_bridge_settings';
	const LOCK_OPT = 'marsos_bridge_lock';
	const CPT      = 'marsos_bridge_job';
	const MAX_KEYS = 500;
	const MAX_MANAGED = 500;

	public static function init() {
		add_action( 'init', array( __CLASS__, 'register_cpt' ) );
		add_action( 'rest_api_init', array( 'Marsos_Bridge_Rest', 'register_routes' ) );
		add_filter( 'rest_post_dispatch', array( 'Marsos_Bridge_Rest', 'format_errors' ), 10, 3 );
		Marsos_Bridge_Admin::init();
	}

	public static function register_cpt() {
		register_post_type(
			self::CPT,
			array(
				'public'              => false,
				'show_ui'             => false,
				'show_in_rest'        => false,
				'show_in_menu'        => false,
				'exclude_from_search' => true,
				'publicly_queryable'  => false,
				'rewrite'             => false,
				'query_var'           => false,
				'supports'            => array( 'title' ),
				'capability_type'     => 'post',
				'map_meta_cap'        => true,
				'label'               => 'MarsOS Bridge jobs',
			)
		);
	}

	public static function defaults() {
		return array(
			'pinUserId'          => 0,
			'pinAppPasswordUuid' => '',
			'pinnedAt'           => '',
			'connectedAppOrigin' => '',
			'keys'               => array(),
			'managed'            => array(),
		);
	}

	public static function activate() {
		self::register_cpt();
		if ( false === get_option( self::OPT, false ) ) {
			add_option( self::OPT, self::defaults(), '', 'no' );
		}
	}

	public static function deactivate() {
		self::purge_transients();
		delete_option( self::LOCK_OPT );
	}

	public static function settings() {
		$s = get_option( self::OPT, array() );
		return array_merge( self::defaults(), is_array( $s ) ? $s : array() );
	}

	public static function save_settings( $s ) {
		if ( false === get_option( self::OPT, false ) ) {
			add_option( self::OPT, $s, '', 'no' );
		} else {
			update_option( self::OPT, $s, false );
		}
	}

	/** Remember a transient name so deactivate/uninstall can delete it without querying wp_options. */
	public static function remember_key( $name ) {
		$s = self::settings();
		if ( ! in_array( $name, $s['keys'], true ) ) {
			$s['keys'][] = $name;
			if ( count( $s['keys'] ) > self::MAX_KEYS ) {
				$s['keys'] = array_slice( $s['keys'], -self::MAX_KEYS );
			}
			self::save_settings( $s );
		}
	}

	/** Registry of managed pages (marsosPageId => wpId), so a deleted page can still be reported. */
	public static function remember_managed( $mid, $wp_id ) {
		$s = self::settings();
		if ( ! is_array( $s['managed'] ) ) {
			$s['managed'] = array();
		}
		if ( isset( $s['managed'][ $mid ] ) && (int) $s['managed'][ $mid ] === (int) $wp_id ) {
			return;
		}
		unset( $s['managed'][ $mid ] );
		$s['managed'][ $mid ] = (int) $wp_id;
		if ( count( $s['managed'] ) > self::MAX_MANAGED ) {
			$s['managed'] = array_slice( $s['managed'], -self::MAX_MANAGED, null, true );
		}
		self::save_settings( $s );
	}

	public static function forget_managed( $mid ) {
		$s = self::settings();
		if ( is_array( $s['managed'] ) && isset( $s['managed'][ $mid ] ) ) {
			unset( $s['managed'][ $mid ] );
			self::save_settings( $s );
		}
	}

	public static function purge_transients() {
		$s = self::settings();
		foreach ( $s['keys'] as $name ) {
			delete_transient( $name );
		}
		$minute = (int) floor( time() / 60 );
		for ( $i = 0; $i < 3; $i++ ) {
			delete_transient( 'marsos_rate_' . ( $minute - $i ) );
		}
		$s['keys'] = array();
		if ( false !== get_option( self::OPT, false ) ) {
			self::save_settings( $s );
		}
	}
}
