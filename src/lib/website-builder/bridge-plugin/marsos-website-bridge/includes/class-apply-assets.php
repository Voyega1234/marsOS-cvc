<?php
/**
 * Unit 1: attachment hash check, alt text and _marsos_asset_sha256 (BRIDGE_API section 4.3).
 * Bytes are never received here: attachments come from core /wp/v2/media.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Apply_Assets {

	/** @return string|null sha256 hex of the original file, or null when unreadable. */
	public static function original_hash( $att_id ) {
		$path = function_exists( 'wp_get_original_image_path' ) ? wp_get_original_image_path( $att_id ) : false;
		if ( ! $path ) {
			$path = get_attached_file( $att_id );
		}
		if ( ! $path || ! is_readable( $path ) ) {
			return null;
		}
		$h = hash_file( 'sha256', $path );
		return $h ? $h : null;
	}

	/** Cheap existence check used by validation. */
	public static function exists( $att_id ) {
		$p = get_post( $att_id );
		return $p && 'attachment' === $p->post_type;
	}

	public static function apply( &$job, $index ) {
		foreach ( $index as $row ) {
			$id = (int) $row['attachmentId'];
			if ( ! self::exists( $id ) ) {
				throw new Marsos_Bridge_Error( 'E_ASSET_MISSING', 'Attachment ' . $id . ' does not exist.', 422, array( 'assetId' => $row['assetId'] ) );
			}
			$want = Marsos_Bridge_Util::hex( $row['sha256'] );
			$have = self::original_hash( $id );
			if ( null === $have || $have !== $want ) {
				throw new Marsos_Bridge_Error( 'E_ASSET_HASH', 'The original file of attachment ' . $id . ' does not match sha256.', 422, array( 'assetId' => $row['assetId'] ) );
			}
			update_post_meta( $id, '_marsos_asset_sha256', 'sha256:' . $have );
			$alt = ! empty( $row['decorative'] ) ? '' : ( isset( $row['alt'] ) ? (string) $row['alt'] : null );
			if ( null !== $alt ) {
				update_post_meta( $id, '_wp_attachment_image_alt', wp_slash( $alt ) );
			}
			$job['report']['mediaTouched'][] = $id;
		}
	}
}
