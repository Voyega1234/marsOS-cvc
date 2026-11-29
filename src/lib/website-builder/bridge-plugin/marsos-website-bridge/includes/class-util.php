<?php
/**
 * Small pure helpers: error type, canonical JSON, hashing.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Error carrying the JSON envelope fields.
 */
class Marsos_Bridge_Error extends Exception {

	/** @var string */
	public $err_code;
	/** @var int */
	public $status;
	/** @var array */
	public $details;

	public function __construct( $err_code, $message, $status = 422, $details = array() ) {
		parent::__construct( $message );
		$this->err_code = $err_code;
		$this->status   = (int) $status;
		$this->details  = $details;
	}
}

class Marsos_Bridge_Util {

	/** @return bool */
	public static function is_list( $a ) {
		if ( ! is_array( $a ) ) {
			return false;
		}
		if ( array() === $a ) {
			return true;
		}
		return array_keys( $a ) === range( 0, count( $a ) - 1 );
	}

	/**
	 * Canonical form: object keys sorted by code unit, lists kept in order.
	 * Empty JSON objects and empty lists both decode to array() and are equal here.
	 */
	public static function canonical( $v ) {
		if ( is_array( $v ) ) {
			if ( self::is_list( $v ) ) {
				$out = array();
				foreach ( $v as $item ) {
					$out[] = self::canonical( $item );
				}
				return $out;
			}
			ksort( $v, SORT_STRING );
			foreach ( $v as $k => $item ) {
				$v[ $k ] = self::canonical( $item );
			}
			return $v;
		}
		return $v;
	}

	public static function json( $v ) {
		return wp_json_encode( $v, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
	}

	/** @return string "sha256:<hex>" of the canonical encoding. */
	public static function hash_canonical( $v ) {
		return 'sha256:' . hash( 'sha256', (string) self::json( self::canonical( $v ) ) );
	}

	/** @return string|null lower-case hex without the "sha256:" prefix, or null when malformed. */
	public static function hex( $sha ) {
		if ( ! is_string( $sha ) ) {
			return null;
		}
		$sha = strtolower( $sha );
		if ( 0 === strpos( $sha, 'sha256:' ) ) {
			$sha = substr( $sha, 7 );
		}
		return preg_match( '/^[a-f0-9]{64}$/', $sha ) ? $sha : null;
	}

	public static function now() {
		return gmdate( 'Y-m-d\TH:i:s\Z' );
	}

	public static function is_uuid( $s ) {
		return is_string( $s ) && (bool) preg_match( '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $s );
	}

	/** @return string[] every element id in an Elementor element tree, depth first. */
	public static function element_ids( $elements ) {
		$ids = array();
		if ( ! is_array( $elements ) ) {
			return $ids;
		}
		foreach ( $elements as $el ) {
			if ( ! is_array( $el ) ) {
				continue;
			}
			if ( isset( $el['id'] ) && is_string( $el['id'] ) ) {
				$ids[] = $el['id'];
			}
			if ( isset( $el['elements'] ) ) {
				$ids = array_merge( $ids, self::element_ids( $el['elements'] ) );
			}
		}
		return $ids;
	}

	/**
	 * True when every key/value of $expected exists in $actual (extra keys in $actual are ignored).
	 * Scalars compare by their string form because Elementor may re-type numbers.
	 *
	 * @return string|null JSON pointer of the first difference, or null when equal.
	 */
	public static function subset_diff( $expected, $actual, $pointer = '' ) {
		if ( is_array( $expected ) ) {
			if ( ! is_array( $actual ) ) {
				return $pointer;
			}
			foreach ( $expected as $k => $v ) {
				$p = $pointer . '/' . str_replace( array( '~', '/' ), array( '~0', '~1' ), (string) $k );
				if ( ! array_key_exists( $k, $actual ) ) {
					return $p;
				}
				$d = self::subset_diff( $v, $actual[ $k ], $p );
				if ( null !== $d ) {
					return $d;
				}
			}
			return null;
		}
		if ( is_array( $actual ) ) {
			return $pointer;
		}
		return ( (string) $expected === (string) $actual ) ? null : $pointer;
	}

	/** @return array decoded JSON object/array or an empty array when $raw is not valid JSON. */
	public static function decode_array( $raw ) {
		if ( is_array( $raw ) ) {
			return $raw;
		}
		if ( ! is_string( $raw ) || '' === $raw ) {
			return array();
		}
		$d = json_decode( $raw, true, 512 );
		return is_array( $d ) ? $d : array();
	}
}
