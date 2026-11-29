<?php
/**
 * Yoast SEO fields per page (seo.json).
 *
 * Values are written as plain post meta under Yoast's own keys, so they stay with the site
 * after the bridge is removed and Yoast reads them like values typed in its own editor box.
 * Nothing here calls Yoast code: when Yoast is inactive the values are stored and wait for it.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Apply_Seo {

	const PREFIX = '_yoast_wpseo_';

	/** Character limits, same as the MarsOS package builder. */
	const LIMITS = array(
		'title'    => 300,
		'metadesc' => 320,
		'focuskw'  => 100,
	);

	/** Every Yoast key this bridge may write. Snapshot and rollback use the same list. */
	public static function meta_keys() {
		$keys = array();
		foreach ( array( 'title', 'metadesc', 'focuskw', 'meta-robots-noindex', 'canonical', 'opengraph-image', 'opengraph-image-id' ) as $k ) {
			$keys[] = self::PREFIX . $k;
		}
		return $keys;
	}

	/**
	 * Text Yoast would store unchanged. Anything else is refused, so the page head never
	 * differs from what MarsOS showed.
	 */
	private static function clean_text( $v, $max ) {
		if ( ! is_string( $v ) ) {
			return false;
		}
		if ( '' === $v ) {
			return true;
		}
		if ( ! wp_check_invalid_utf8( $v ) || mb_strlen( $v, 'UTF-8' ) > $max ) {
			return false;
		}
		// No markup, no control characters, no Yoast variables, no percent octets (Yoast strips those).
		if ( preg_match( '`[<>\x00-\x1F\x7F]|%%|%[a-f0-9]{2}`i', $v ) ) {
			return false;
		}
		return trim( $v ) === $v && false === strpos( $v, '  ' );
	}

	private static function asset_map( $assets ) {
		$map = array();
		if ( is_array( $assets ) ) {
			foreach ( $assets as $row ) {
				if ( is_array( $row ) && isset( $row['assetId'], $row['attachmentId'] ) ) {
					$map[ (string) $row['assetId'] ] = (int) $row['attachmentId'];
				}
			}
		}
		return $map;
	}

	/**
	 * @param mixed    $doc       Decoded seo.json.
	 * @param string   $path      Package path, for the issue list.
	 * @param string[] $page_mids Page ids present in the package.
	 * @param mixed    $assets    Decoded assets/index.json.
	 * @return array[] Issues in the validator's shape.
	 */
	public static function validate( $doc, $path, $page_mids, $assets ) {
		$issues = array();
		$add    = function ( $pointer, $message ) use ( &$issues, $path ) {
			$issues[] = array( 'code' => 'E_SCHEMA', 'path' => $path, 'pointer' => $pointer, 'message' => $message );
		};
		if ( ! is_array( $doc ) || ! isset( $doc['pages'] ) || ! is_array( $doc['pages'] ) || count( $doc ) !== 1 ) {
			$add( '', 'seo.json must be an object with exactly one key "pages"' );
			return $issues;
		}
		$map     = self::asset_map( $assets );
		$allowed = array( 'title', 'metadesc', 'focuskw', 'noindex', 'canonical', 'ogImageAssetId' );
		foreach ( $doc['pages'] as $mid => $entry ) {
			$ptr = '/pages/' . $mid;
			if ( ! in_array( (string) $mid, $page_mids, true ) ) {
				$add( $ptr, 'page is not in the package' );
				continue;
			}
			if ( ! is_array( $entry ) ) {
				$add( $ptr, 'entry must be an object' );
				continue;
			}
			foreach ( array_keys( $entry ) as $k ) {
				if ( ! in_array( (string) $k, $allowed, true ) ) {
					$add( $ptr . '/' . $k, 'unknown field' );
				}
			}
			foreach ( self::LIMITS as $field => $max ) {
				if ( ! isset( $entry[ $field ] ) || ! self::clean_text( $entry[ $field ], $max ) ) {
					$add( $ptr . '/' . $field, 'must be plain text of at most ' . $max . ' characters, without markup, "%%", percent codes, or stray spaces' );
				}
			}
			if ( ! isset( $entry['noindex'] ) || ! is_bool( $entry['noindex'] ) ) {
				$add( $ptr . '/noindex', 'must be true or false' );
			}
			if ( isset( $entry['canonical'] ) ) {
				$c = $entry['canonical'];
				if ( ! is_string( $c ) || strlen( $c ) > 2048 || ! preg_match( '`^https?://[^\s<>"\'\\\\]+$`i', $c ) || ! wp_parse_url( $c, PHP_URL_HOST ) ) {
					$add( $ptr . '/canonical', 'must be an absolute http(s) URL' );
				}
			}
			if ( isset( $entry['ogImageAssetId'] ) && ( ! is_string( $entry['ogImageAssetId'] ) || ! isset( $map[ $entry['ogImageAssetId'] ] ) ) ) {
				$add( $ptr . '/ogImageAssetId', 'asset is not in assets/index.json' );
			}
		}
		return $issues;
	}

	/**
	 * Meta this entry asks for. A null value means "the key must not exist" (Yoast default).
	 *
	 * @return array<string,string|null>
	 */
	public static function wanted( $entry, $assets ) {
		$want = array();
		foreach ( array_keys( self::LIMITS ) as $field ) {
			$v                             = isset( $entry[ $field ] ) ? (string) $entry[ $field ] : '';
			$want[ self::PREFIX . $field ] = '' === $v ? null : $v;
		}
		$want[ self::PREFIX . 'meta-robots-noindex' ] = ! empty( $entry['noindex'] ) ? '1' : null;
		$want[ self::PREFIX . 'canonical' ]           = ! empty( $entry['canonical'] ) ? (string) $entry['canonical'] : null;
		$image_url                                    = null;
		$image_id                                     = null;
		if ( ! empty( $entry['ogImageAssetId'] ) ) {
			$map = self::asset_map( $assets );
			$att = isset( $map[ $entry['ogImageAssetId'] ] ) ? $map[ $entry['ogImageAssetId'] ] : 0;
			$url = $att ? wp_get_attachment_url( $att ) : false;
			if ( $url ) {
				$image_url = (string) $url;
				$image_id  = (string) $att;
			}
		}
		$want[ self::PREFIX . 'opengraph-image' ]    = $image_url;
		$want[ self::PREFIX . 'opengraph-image-id' ] = $image_id;
		return $want;
	}

	/** Unit "seo": runs after every page was saved, so Yoast refreshes its own index once per page. */
	public static function apply( &$job, $doc, $assets ) {
		$pages   = isset( $job['touched']['pages'] ) ? $job['touched']['pages'] : array();
		$entries = isset( $doc['pages'] ) && is_array( $doc['pages'] ) ? $doc['pages'] : array();
		$written = 0;
		$skipped = 0;
		$done    = array();
		foreach ( $entries as $mid => $entry ) {
			if ( ! isset( $pages[ $mid ] ) ) {
				++$skipped;
				continue;
			}
			$id = (int) $pages[ $mid ]['wpId'];
			foreach ( self::wanted( $entry, $assets ) as $key => $value ) {
				if ( null === $value ) {
					delete_post_meta( $id, $key );
				} else {
					update_post_meta( $id, $key, wp_slash( $value ) );
				}
			}
			$done[] = (string) $mid;
			++$written;
		}
		$job['touched']['seo'] = $done;
		$job['report']['seo']  = array( 'written' => $written, 'skipped' => $skipped );
		Marsos_Bridge_Jobs::log( $job, 'seo written for ' . $written . ' pages' );
	}

	private static function same( $key, $want, $have ) {
		if ( self::PREFIX . 'canonical' === $key || self::PREFIX . 'opengraph-image' === $key ) {
			// Yoast may percent-encode the path; both spellings name the same address.
			return rawurldecode( (string) $want ) === rawurldecode( (string) $have );
		}
		return (string) $want === (string) $have;
	}

	/** @return array|null [ marsosPageId, meta key ] of the first difference, or null when all match. */
	public static function verify( $job, $doc, $assets ) {
		$pages   = isset( $job['touched']['pages'] ) ? $job['touched']['pages'] : array();
		$entries = isset( $doc['pages'] ) && is_array( $doc['pages'] ) ? $doc['pages'] : array();
		$done    = isset( $job['touched']['seo'] ) && is_array( $job['touched']['seo'] ) ? $job['touched']['seo'] : array();
		foreach ( $done as $mid ) {
			if ( ! isset( $pages[ $mid ], $entries[ $mid ] ) ) {
				return array( $mid, '' );
			}
			$id = (int) $pages[ $mid ]['wpId'];
			foreach ( self::wanted( $entries[ $mid ], $assets ) as $key => $value ) {
				$exists = metadata_exists( 'post', $id, $key );
				if ( null === $value ) {
					if ( $exists ) {
						return array( $mid, $key );
					}
				} elseif ( ! $exists || ! self::same( $key, $value, get_post_meta( $id, $key, true ) ) ) {
					return array( $mid, $key );
				}
			}
		}
		return null;
	}
}
