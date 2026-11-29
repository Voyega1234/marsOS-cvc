<?php
/**
 * Read-only drift report: was a managed page edited in WordPress after the last import, or deleted?
 * The baseline is the hash written at import time (_marsos_pushed_sha256). Nothing is written here.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Drift {

	/**
	 * @return array array( pages[], deleted[], summary ).
	 *   pages[]   existing managed pages, state unchanged | changed | unknown (no baseline yet)
	 *   deleted[] managed pages that no longer exist (removed, or in the trash)
	 */
	public static function report() {
		$s       = Marsos_Bridge_Plugin::settings();
		$managed = is_array( $s['managed'] ) ? $s['managed'] : array();
		$pages   = array();
		$seen    = array();
		$sum     = array( 'changed' => 0, 'deleted' => 0, 'unchanged' => 0, 'unknown' => 0 );

		foreach ( Marsos_Bridge_Apply_Pages::all_managed() as $p ) {
			$mid     = (string) get_post_meta( $p->ID, '_marsos_page_id', true );
			$pushed  = (string) get_post_meta( $p->ID, '_marsos_pushed_sha256', true );
			$current = Marsos_Bridge_Apply_Pages::current_hash( $p->ID );
			if ( '' === $pushed ) {
				$state = 'unknown';
			} else {
				$state = ( $pushed === $current ) ? 'unchanged' : 'changed';
			}
			++$sum[ $state ];
			$seen[ $mid ] = true;
			$pages[]      = array(
				'wpId'          => (int) $p->ID,
				'marsosPageId'  => $mid,
				'status'        => $p->post_status,
				'state'         => $state,
				'pushedSha256'  => '' === $pushed ? null : $pushed,
				'currentSha256' => $current,
				'drift'         => 'changed' === $state,
				'modifiedAt'    => gmdate( 'Y-m-d\TH:i:s\Z', (int) strtotime( $p->post_modified_gmt . ' UTC' ) ),
			);
		}

		$deleted = array();
		foreach ( $managed as $mid => $wp_id ) {
			$mid = (string) $mid;
			if ( isset( $seen[ $mid ] ) ) {
				continue;
			}
			$post = get_post( (int) $wp_id );
			if ( $post && 'trash' !== $post->post_status && 'auto-draft' !== $post->post_status ) {
				continue; // Still there (beyond the listing cap); not reported as deleted.
			}
			++$sum['deleted'];
			$deleted[] = array(
				'wpId'         => (int) $wp_id,
				'marsosPageId' => $mid,
				'status'       => $post ? $post->post_status : null,
				'state'        => 'deleted',
			);
		}
		return array( $pages, $deleted, $sum );
	}

	/** Kit drift in the same vocabulary. */
	public static function kit_state( $pushed, $current ) {
		if ( '' === $pushed ) {
			return 'unknown';
		}
		return $pushed === $current ? 'unchanged' : 'changed';
	}
}
