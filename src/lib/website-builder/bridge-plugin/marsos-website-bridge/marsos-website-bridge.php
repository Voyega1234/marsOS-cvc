<?php
/**
 * Plugin Name:       MarsOS Website Bridge
 * Description:       Receives a pre-compiled site package from MarsOS and applies it as native Elementor data. Registers no widgets, shortcodes, blocks or front-end hooks.
 * Version:           0.2.0
 * Requires at least: 6.8
 * Requires PHP:      7.4
 * Requires Plugins:  elementor
 * License:           GPLv2 or later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       marsos-website-bridge
 * Update URI:        false
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'MARSOS_BRIDGE_VERSION', '0.2.0' );
define( 'MARSOS_BRIDGE_API', 1 );
define( 'MARSOS_BRIDGE_FILE', __FILE__ );
define( 'MARSOS_BRIDGE_DIR', plugin_dir_path( __FILE__ ) );
define( 'MARSOS_BRIDGE_NS', 'marsos-bridge/v1' );

foreach ( array(
	'util',
	'sanitizer',
	'plugin',
	'rest',
	'auth',
	'idempotency',
	'jobs',
	'capabilities',
	'package',
	'validator',
	'snapshot',
	'apply-kit',
	'apply-assets',
	'apply-pages',
	'apply-options',
	'apply-seo',
	'verify',
	'rollback',
	'drift',
	'import',
	'disconnect',
	'admin',
) as $marsos_bridge_part ) {
	require_once MARSOS_BRIDGE_DIR . 'includes/class-' . $marsos_bridge_part . '.php';
}
unset( $marsos_bridge_part );

register_activation_hook( __FILE__, array( 'Marsos_Bridge_Plugin', 'activate' ) );
register_deactivation_hook( __FILE__, array( 'Marsos_Bridge_Plugin', 'deactivate' ) );

Marsos_Bridge_Plugin::init();
