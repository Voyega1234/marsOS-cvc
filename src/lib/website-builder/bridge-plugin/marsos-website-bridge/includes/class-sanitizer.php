<?php
/**
 * kses allow-list comparison (COMPONENT_SCHEMA section 5). Never mutates; only compares.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Sanitizer {

	/** @var array|null */
	private static $allow = null;

	/** @return array */
	public static function allowlist() {
		if ( null === self::$allow ) {
			self::$allow = require MARSOS_BRIDGE_DIR . 'includes/allowlist.php';
		}
		return self::$allow;
	}

	/** @return array wp_kses allowed-html array for a text class. */
	public static function kses_for( $class ) {
		$a = self::allowlist();
		if ( 'plain' === $class ) {
			return array();
		}
		if ( 'rich' === $class ) {
			return array_merge( $a['ksesInline'], $a['ksesRichExtra'] );
		}
		return $a['ksesInline'];
	}

	/**
	 * @return string|null null when the value is clean, otherwise an error code.
	 */
	public static function check( $value, $class ) {
		if ( ! is_string( $value ) ) {
			return 'E_SCHEMA';
		}
		$a = self::allowlist();
		if ( wp_kses( $value, self::kses_for( $class ), $a['protocols'] ) !== $value ) {
			return 'E_UNSAFE_HTML';
		}
		if ( 'plain' !== $class ) {
			// A target other than _blank is not allowed. kses keeps the attribute, so check it here.
			if ( preg_match_all( '/\starget\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s>]+))/i', $value, $m, PREG_SET_ORDER ) ) {
				foreach ( $m as $hit ) {
					$v = isset( $hit[3] ) ? $hit[3] : ( isset( $hit[2] ) && '' !== $hit[2] ? $hit[2] : $hit[1] );
					if ( '_blank' !== $v ) {
						return 'E_UNSAFE_HTML';
					}
				}
			}
		}
		return null;
	}

	/** True when a string is a javascript:, data: or vbscript: URL (after removing control chars and spaces). */
	public static function is_unsafe_scheme( $value ) {
		if ( ! is_string( $value ) ) {
			return false;
		}
		$v = strtolower( preg_replace( '/[\x00-\x20\x7f]+/', '', $value ) );
		return (bool) preg_match( '/^(javascript|data|vbscript):/', $v );
	}

	/** Allowed URL: http, https, mailto, tel, relative, or #fragment. */
	public static function is_allowed_url( $url ) {
		if ( ! is_string( $url ) ) {
			return false;
		}
		if ( '' === $url ) {
			return true;
		}
		if ( self::is_unsafe_scheme( $url ) ) {
			return false;
		}
		if ( preg_match( '/^([a-z][a-z0-9+.\-]*):/i', $url, $m ) ) {
			return in_array( strtolower( $m[1] ), array( 'http', 'https', 'mailto', 'tel' ), true );
		}
		return true;
	}
}
