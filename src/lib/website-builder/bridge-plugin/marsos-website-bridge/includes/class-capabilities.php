<?php
/**
 * GET /capabilities (BRIDGE_API section 5) and the numeric limits.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Capabilities {

	const ELEMENTOR_FLOOR  = '3.25.0';
	const ELEMENTOR_TESTED = '4.4.';

	public static function elementor_active() {
		return class_exists( '\Elementor\Plugin' ) && isset( \Elementor\Plugin::$instance ) && defined( 'ELEMENTOR_VERSION' );
	}

	public static function elementor_version() {
		return defined( 'ELEMENTOR_VERSION' ) ? (string) ELEMENTOR_VERSION : null;
	}

	public static function elementor_supported() {
		return self::elementor_active() && version_compare( (string) self::elementor_version(), self::ELEMENTOR_FLOOR, '>=' );
	}

	public static function feature_active( $name ) {
		if ( ! self::elementor_active() ) {
			return false;
		}
		try {
			return (bool) \Elementor\Plugin::$instance->experiments->is_feature_active( $name );
		} catch ( Throwable $t ) {
			return false;
		}
	}

	public static function plugin_active( $file ) {
		if ( ! function_exists( 'is_plugin_active' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}
		return is_plugin_active( $file );
	}

	public static function limits() {
		$post_max = (int) wp_convert_hr_to_bytes( (string) ini_get( 'post_max_size' ) );
		$part     = 1048576;
		if ( $post_max > 0 ) {
			$part = (int) min( $part, floor( $post_max / 2 ) );
		}
		$exec   = (int) ini_get( 'max_execution_time' );
		$budget = 15000;
		if ( $exec > 0 ) {
			$budget = (int) min( 15000, ( $exec - 10 ) * 1000 );
		}
		$budget = max( 5000, $budget );
		return array(
			'maxPartBytes'       => $part,
			'maxParts'           => 200,
			'maxPackageBytes'    => 50331648,
			'maxPages'           => 100,
			'stepBudgetMs'       => $budget,
			'rateLimitPerMinute' => Marsos_Bridge_Auth::RATE_PER_MINUTE,
		);
	}

	/** @return string[] names of catalogue widgets that this Elementor has registered. */
	public static function registered_widgets() {
		if ( ! self::elementor_active() ) {
			return array();
		}
		try {
			$types = \Elementor\Plugin::$instance->widgets_manager->get_widget_types();
		} catch ( Throwable $t ) {
			return array();
		}
		$a   = Marsos_Bridge_Sanitizer::allowlist();
		$out = array();
		foreach ( array_keys( $a['widgets'] ) as $name ) {
			if ( is_array( $types ) && isset( $types[ $name ] ) ) {
				$out[] = $name;
			}
		}
		return $out;
	}

	/** @return string[] slugs of active cache plugins from a fixed list. */
	public static function collect_cache_plugins() {
		$cache = array();
		foreach ( array(
			'wp-rocket'       => 'wp-rocket/wp-rocket.php',
			'w3-total-cache'  => 'w3-total-cache/w3-total-cache.php',
			'litespeed-cache' => 'litespeed-cache/litespeed-cache.php',
			'wp-super-cache'  => 'wp-super-cache/wp-cache.php',
			'autoptimize'     => 'autoptimize/autoptimize.php',
		) as $slug => $file ) {
			if ( self::plugin_active( $file ) ) {
				$cache[] = $slug;
			}
		}
		return $cache;
	}

	public static function collect() {
		global $wp_version;
		$a      = Marsos_Bridge_Sanitizer::allowlist();
		$theme  = wp_get_theme();
		$user   = wp_get_current_user();
		$active = self::elementor_active();

		$kit_id = 0;
		if ( $active ) {
			try {
				$kit_id = (int) \Elementor\Plugin::$instance->kits_manager->get_active_id();
			} catch ( Throwable $t ) {
				$kit_id = 0;
			}
		}

		$cache = array();
		foreach ( array(
			'wp-rocket'        => 'wp-rocket/wp-rocket.php',
			'w3-total-cache'   => 'w3-total-cache/w3-total-cache.php',
			'litespeed-cache'  => 'litespeed-cache/litespeed-cache.php',
			'wp-super-cache'   => 'wp-super-cache/wp-cache.php',
			'autoptimize'      => 'autoptimize/autoptimize.php',
		) as $slug => $file ) {
			if ( self::plugin_active( $file ) ) {
				$cache[] = $slug;
			}
		}

		$forms = array();
		foreach ( $a['shortcodePlugin'] as $slug => $file ) {
			$forms[ $slug ] = self::plugin_active( $file );
		}
		$supported = self::elementor_supported();

		return array(
			'bridge'       => array(
				'version'   => MARSOS_BRIDGE_VERSION,
				'api'       => MARSOS_BRIDGE_API,
				'supported' => $supported,
			),
			'wp'           => array(
				'version'     => (string) $wp_version,
				'multisite'   => is_multisite(),
				'https'       => is_ssl(),
				'environment' => wp_get_environment_type(),
				'locale'      => get_locale(),
				'blogPublic'  => '0' !== (string) get_option( 'blog_public', '1' ),
				'permalinks'  => (string) get_option( 'permalink_structure', '' ),
			),
			'php'          => array(
				'version'          => PHP_VERSION,
				'maxExecutionTime' => (int) ini_get( 'max_execution_time' ),
				'memoryLimit'      => (string) ini_get( 'memory_limit' ),
				'postMaxSize'      => (string) ini_get( 'post_max_size' ),
				'uploadMaxFilesize' => (string) ini_get( 'upload_max_filesize' ),
			),
			'elementor'    => array(
				'active'         => $active,
				'version'        => self::elementor_version(),
				'tested'         => $active && 0 === strpos( (string) self::elementor_version(), self::ELEMENTOR_TESTED ),
				'features'       => array(
					'container'       => self::feature_active( 'container' ),
					'nested-elements' => self::feature_active( 'nested-elements' ),
				),
				'kitId'          => $kit_id,
				'cssPrintMethod' => 'internal' === get_option( 'elementor_css_print_method', '' ) ? 'internal' : 'external',
				'widgets'        => self::registered_widgets(),
			),
			'elementorPro' => array(
				'active'        => defined( 'ELEMENTOR_PRO_VERSION' ),
				'version'       => defined( 'ELEMENTOR_PRO_VERSION' ) ? (string) ELEMENTOR_PRO_VERSION : null,
				'licenseActive' => null,
			),
			'theme'        => array(
				'stylesheet' => $theme->get_stylesheet(),
				'template'   => $theme->get_template(),
				'version'    => (string) $theme->get( 'Version' ),
			),
			'yoast'        => array(
				'active'  => defined( 'WPSEO_VERSION' ),
				'version' => defined( 'WPSEO_VERSION' ) ? (string) WPSEO_VERSION : null,
			),
			'formPlugins'  => $forms,
			'cachePlugins' => $cache,
			'user'         => array(
				'id'             => (int) $user->ID,
				'manageOptions'  => current_user_can( 'manage_options' ),
				'unfilteredHtml' => current_user_can( 'unfiltered_html' ),
			),
			'limits'       => self::limits(),
		);
	}
}
