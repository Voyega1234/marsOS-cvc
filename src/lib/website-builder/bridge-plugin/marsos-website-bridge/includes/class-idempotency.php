<?php
/**
 * Idempotency-Key store (BRIDGE_API section 2.4). Transients, 24 h, no custom tables.
 * Only successful (2xx) responses are stored, so a retry after a failed call is executed again.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Idempotency {

	const TTL = DAY_IN_SECONDS;

	/** @return string the validated key. */
	public static function key( $request ) {
		$key = trim( (string) $request->get_header( 'idempotency-key' ) );
		if ( '' === $key || ! Marsos_Bridge_Util::is_uuid( $key ) ) {
			throw new Marsos_Bridge_Error( 'E_IDEMPOTENCY_REQUIRED', 'A POST needs an Idempotency-Key header holding a UUID.', 400 );
		}
		return strtolower( $key );
	}

	private static function name( $key ) {
		return 'marsos_idem_' . hash( 'sha256', $key );
	}

	/**
	 * @return array|null array(status, data) to replay, or null when the key is new.
	 * @throws Marsos_Bridge_Error On key reuse with a different body.
	 */
	public static function lookup( $key, $body ) {
		$rec = get_transient( self::name( $key ) );
		if ( ! is_array( $rec ) || ! isset( $rec['bodySha'] ) ) {
			return null;
		}
		if ( ! hash_equals( (string) $rec['bodySha'], hash( 'sha256', $body ) ) ) {
			throw new Marsos_Bridge_Error( 'E_IDEMPOTENCY_MISMATCH', 'This Idempotency-Key was already used with a different body.', 422 );
		}
		return array( (int) $rec['status'], $rec['response'] );
	}

	public static function store( $key, $body, $status, $data ) {
		$name = self::name( $key );
		set_transient(
			$name,
			array(
				'bodySha'  => hash( 'sha256', $body ),
				'status'   => (int) $status,
				'response' => $data,
			),
			self::TTL
		);
		Marsos_Bridge_Plugin::remember_key( $name );
	}
}
