<?php
/**
 * permission_callback for every route (BRIDGE_API section 2.1) and the per-site rate limit.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Auth {

	const RATE_PER_MINUTE = 60;

	/** @var array {userId, uuid} of the authenticated caller for this request. */
	public static $ctx = array();

	private static function fail( $code, $message, $status ) {
		return new WP_Error( $code, $message, array( 'status' => $status ) );
	}

	public static function https_ok() {
		if ( is_ssl() ) {
			return true;
		}
		if ( 'local' !== wp_get_environment_type() ) {
			return false;
		}
		$host = strtolower( (string) wp_parse_url( home_url(), PHP_URL_HOST ) );
		return in_array( $host, array( 'localhost', '127.0.0.1', '::1', '[::1]' ), true )
			|| ( strlen( $host ) > 10 && '.localhost' === substr( $host, -10 ) );
	}

	/**
	 * @param WP_REST_Request $request Request.
	 * @return true|WP_Error
	 */
	public static function check( $request ) {
		if ( ! self::https_ok() ) {
			return self::fail( 'E_HTTPS_REQUIRED', 'HTTPS is required.', 403 );
		}

		$uuid = function_exists( 'rest_get_authenticated_app_password' ) ? rest_get_authenticated_app_password() : null;
		if ( ! is_user_logged_in() || empty( $uuid ) ) {
			return self::fail( 'E_AUTH', 'Authenticate with a WordPress Application Password.', 401 );
		}
		if ( ! current_user_can( 'manage_options' ) ) {
			return self::fail( 'E_FORBIDDEN', 'The user needs the manage_options capability.', 403 );
		}

		$rate = self::rate_limit();
		if ( true !== $rate ) {
			return $rate;
		}

		$uid = get_current_user_id();
		$s   = Marsos_Bridge_Plugin::settings();
		if ( empty( $s['pinUserId'] ) ) {
			if ( 'GET' === $request->get_method() && '/' . MARSOS_BRIDGE_NS . '/status' === $request->get_route() ) {
				$s['pinUserId']          = $uid;
				$s['pinAppPasswordUuid'] = (string) $uuid;
				$s['pinnedAt']           = Marsos_Bridge_Util::now();
				Marsos_Bridge_Plugin::save_settings( $s );
			} else {
				return self::fail( 'E_PIN_MISMATCH', 'This bridge is not connected yet. Call GET /status first.', 403 );
			}
		} elseif ( (int) $s['pinUserId'] !== $uid || ! hash_equals( (string) $s['pinAppPasswordUuid'], (string) $uuid ) ) {
			return self::fail( 'E_PIN_MISMATCH', 'This bridge is pinned to another user or application password.', 403 );
		}

		self::$ctx = array(
			'userId' => $uid,
			'uuid'   => (string) $uuid,
		);
		return true;
	}

	/** @return true|WP_Error */
	private static function rate_limit() {
		$name = 'marsos_rate_' . (int) floor( time() / 60 );
		$n    = (int) get_transient( $name );
		if ( $n >= self::RATE_PER_MINUTE ) {
			return self::fail( 'E_RATE_LIMIT', 'More than 60 requests in a minute.', 429 );
		}
		set_transient( $name, $n + 1, 120 );
		return true;
	}
}
