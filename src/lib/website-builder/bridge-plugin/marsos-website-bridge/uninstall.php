<?php
/**
 * Runs when the plugin is deleted. Removes the bridge's own data only.
 * Pages, Elementor meta, the kit, menus, attachments and options of the site stay.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

// 1. Job posts and their meta.
$marsos_jobs = get_posts(
	array(
		'post_type'        => 'marsos_bridge_job',
		'post_status'      => 'any',
		'numberposts'      => -1,
		'fields'           => 'ids',
		'suppress_filters' => true,
	)
);
foreach ( $marsos_jobs as $marsos_job_id ) {
	wp_delete_post( (int) $marsos_job_id, true );
}

// 2. Transients recorded by the plugin, then the options.
$marsos_settings = get_option( 'marsos_bridge_settings', array() );
if ( is_array( $marsos_settings ) && ! empty( $marsos_settings['keys'] ) && is_array( $marsos_settings['keys'] ) ) {
	foreach ( $marsos_settings['keys'] as $marsos_key ) {
		delete_transient( (string) $marsos_key );
	}
}
$marsos_minute = (int) floor( time() / 60 );
for ( $marsos_i = 0; $marsos_i < 3; $marsos_i++ ) {
	delete_transient( 'marsos_rate_' . ( $marsos_minute - $marsos_i ) );
}
delete_option( 'marsos_bridge_settings' );
delete_option( 'marsos_bridge_lock' );

// 3. Identity and drift meta.
foreach ( array( '_marsos_page_id', '_marsos_pushed_sha256', '_marsos_last_job', '_marsos_asset_sha256' ) as $marsos_meta_key ) {
	delete_post_meta_by_key( $marsos_meta_key );
}
delete_metadata( 'term', 0, '_marsos_menu_key', '', true );
