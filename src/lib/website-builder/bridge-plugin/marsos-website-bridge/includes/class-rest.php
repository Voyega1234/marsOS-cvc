<?php
/**
 * Route registration, JSON error envelope, request body handling.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Rest {

	public static function register_routes() {
		$perm = array( 'Marsos_Bridge_Auth', 'check' );

		register_rest_route(
			MARSOS_BRIDGE_NS,
			'/status',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'route_status' ),
				'permission_callback' => $perm,
			)
		);
		register_rest_route(
			MARSOS_BRIDGE_NS,
			'/capabilities',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'route_capabilities' ),
				'permission_callback' => $perm,
			)
		);
		register_rest_route(
			MARSOS_BRIDGE_NS,
			'/validate-package',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'route_validate' ),
				'permission_callback' => $perm,
			)
		);
		register_rest_route(
			MARSOS_BRIDGE_NS,
			'/import',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'route_import' ),
				'permission_callback' => $perm,
			)
		);
		register_rest_route(
			MARSOS_BRIDGE_NS,
			'/rollback',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'route_rollback' ),
				'permission_callback' => $perm,
			)
		);
		register_rest_route(
			MARSOS_BRIDGE_NS,
			'/disconnect',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'route_disconnect' ),
				'permission_callback' => $perm,
			)
		);
		register_rest_route(
			MARSOS_BRIDGE_NS,
			'/import/(?P<job_id>[a-f0-9]{32})',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'route_import_get' ),
				'permission_callback' => $perm,
			)
		);
	}

	/* ---------- helpers ---------- */

	public static function respond( $data, $status = 200, $headers = array() ) {
		$r = new WP_REST_Response( $data, $status );
		foreach ( $headers as $k => $v ) {
			$r->header( $k, $v );
		}
		return $r;
	}

	public static function error_response( Marsos_Bridge_Error $e ) {
		$headers = array();
		if ( 'E_RATE_LIMIT' === $e->err_code ) {
			$headers['Retry-After'] = '60';
		}
		return self::respond(
			array(
				'code'    => $e->err_code,
				'message' => $e->getMessage(),
				'details' => empty( $e->details ) ? new stdClass() : $e->details,
			),
			$e->status,
			$headers
		);
	}

	/** Re-shapes core errors (permission_callback failures) into the bridge envelope. */
	public static function format_errors( $result, $server, $request ) {
		if ( 0 !== strpos( (string) $request->get_route(), '/' . MARSOS_BRIDGE_NS ) ) {
			return $result;
		}
		if ( is_wp_error( $result ) ) {
			$status = 500;
			$d      = $result->get_error_data();
			if ( is_array( $d ) && isset( $d['status'] ) ) {
				$status = (int) $d['status'];
			}
			$result = new WP_REST_Response(
				array(
					'code'    => $result->get_error_code(),
					'message' => $result->get_error_message(),
				),
				$status
			);
		}
		if ( ! ( $result instanceof WP_REST_Response ) || ! $result->is_error() ) {
			return $result;
		}
		$d = $result->get_data();
		if ( is_array( $d ) && array_key_exists( 'details', $d ) ) {
			return $result;
		}
		$code = ( is_array( $d ) && isset( $d['code'] ) ) ? (string) $d['code'] : 'E_INTERNAL';
		if ( 0 !== strpos( $code, 'E_' ) ) {
			$code = ( 401 === $result->get_status() ) ? 'E_AUTH' : ( 404 === $result->get_status() ? 'E_NOT_FOUND' : 'E_INTERNAL' );
		}
		$out = new WP_REST_Response(
			array(
				'code'    => $code,
				'message' => ( is_array( $d ) && isset( $d['message'] ) ) ? (string) $d['message'] : 'Request failed.',
				'details' => new stdClass(),
			),
			$result->get_status()
		);
		if ( 'E_RATE_LIMIT' === $code ) {
			$out->header( 'Retry-After', '60' );
		}
		return $out;
	}

	/** @return array decoded JSON body. */
	private static function body( $request, $max_bytes ) {
		$raw = (string) $request->get_body();
		if ( strlen( $raw ) > $max_bytes ) {
			throw new Marsos_Bridge_Error( 'E_PART_SIZE', 'Request body is larger than the limit.', 413, array( 'maxBytes' => $max_bytes ) );
		}
		$data = json_decode( $raw, true, 512 );
		if ( ! is_array( $data ) ) {
			throw new Marsos_Bridge_Error( 'E_SCHEMA', 'Body must be a JSON object.', 422 );
		}
		return array( $raw, $data );
	}

	/**
	 * Runs a handler with the standard error envelope and optional idempotency.
	 *
	 * @param WP_REST_Request $request  Request.
	 * @param callable        $fn       Receives the decoded body (or null for GET); returns array(status, data).
	 * @param int             $max_body Maximum body size for POST.
	 */
	private static function run( $request, $fn, $max_body = 0, $store_replay = true ) {
		try {
			$data = null;
			$raw  = '';
			if ( 'POST' === $request->get_method() ) {
				list( $raw, $data ) = self::body( $request, $max_body );
				$key                = Marsos_Bridge_Idempotency::key( $request );
				$hit                = Marsos_Bridge_Idempotency::lookup( $key, $raw );
				if ( null !== $hit ) {
					return self::respond( $hit[1], $hit[0], array( 'Idempotent-Replay' => 'true' ) );
				}
			}
			list( $status, $out ) = call_user_func( $fn, $data );
			if ( $store_replay && 'POST' === $request->get_method() && $status >= 200 && $status < 300 ) {
				Marsos_Bridge_Idempotency::store( $key, $raw, $status, $out );
			}
			return self::respond( $out, $status );
		} catch ( Marsos_Bridge_Error $e ) {
			return self::error_response( $e );
		} catch ( Throwable $t ) {
			return self::error_response( new Marsos_Bridge_Error( 'E_INTERNAL', 'Unexpected error.', 500 ) );
		}
	}

	/* ---------- routes ---------- */

	public static function route_status( $request ) {
		return self::run(
			$request,
			function () {
				return array( 200, Marsos_Bridge_Import::status() );
			}
		);
	}

	public static function route_capabilities( $request ) {
		return self::run(
			$request,
			function () {
				return array( 200, Marsos_Bridge_Capabilities::collect() );
			}
		);
	}

	public static function route_validate( $request ) {
		return self::run(
			$request,
			function ( $body ) {
				return array( 200, Marsos_Bridge_Import::validate_package( $body ) );
			},
			1048576
		);
	}

	public static function route_import( $request ) {
		$limits = Marsos_Bridge_Capabilities::limits();
		$max    = (int) ( $limits['maxPartBytes'] * 1.37 ) + 65536;
		return self::run(
			$request,
			function ( $body ) {
				return Marsos_Bridge_Import::dispatch( $body );
			},
			$max
		);
	}

	public static function route_rollback( $request ) {
		return self::run(
			$request,
			function ( $body ) {
				$id = isset( $body['importJobId'] ) ? $body['importJobId'] : null;
				if ( ! is_string( $id ) || ! preg_match( '/^[a-f0-9]{32}$/', $id ) ) {
					throw new Marsos_Bridge_Error( 'E_SCHEMA', 'importJobId must be 32 hex characters', 422 );
				}
				if ( array_key_exists( 'force', $body ) && ! is_bool( $body['force'] ) ) {
					throw new Marsos_Bridge_Error( 'E_SCHEMA', 'force must be true or false', 422 );
				}
				return Marsos_Bridge_Rollback::manual( $id, ! empty( $body['force'] ) );
			},
			4096
		);
	}

	public static function route_disconnect( $request ) {
		// The answer is not stored for replay: disconnect removes the replay store and the plugin itself.
		return self::run(
			$request,
			function ( $body ) {
				return Marsos_Bridge_Disconnect::run( $body );
			},
			4096,
			false
		);
	}

	public static function route_import_get( $request ) {
		$job_id = (string) $request->get_param( 'job_id' );
		return self::run(
			$request,
			function () use ( $job_id ) {
				return array( 200, Marsos_Bridge_Import::get( $job_id ) );
			}
		);
	}
}
