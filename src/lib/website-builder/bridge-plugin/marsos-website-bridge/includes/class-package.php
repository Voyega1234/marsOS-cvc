<?php
/**
 * Package transport: manifest checks, begin/part/commit storage (BRIDGE_API section 4).
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Package {

	const FIXED = array(
		'DESIGN.md'                  => 'design',
		'design-system.json'         => 'design-system',
		'site-settings.json'         => 'site-settings',
		'navigation.json'            => 'navigation',
		'seo.json'                   => 'seo',
		'required-dependencies.json' => 'dependencies',
		'assets/index.json'          => 'assets',
	);

	/** @return array array(kind, id|null) or array(null, null) for a path that is not allowed. */
	public static function path_kind( $path ) {
		if ( ! is_string( $path ) ) {
			return array( null, null );
		}
		if ( isset( self::FIXED[ $path ] ) ) {
			return array( self::FIXED[ $path ], null );
		}
		if ( preg_match( '#^pages/([A-Za-z0-9_-]{1,64})\.json$#', $path, $m ) ) {
			return array( 'page', $m[1] );
		}
		if ( preg_match( '#^templates/([A-Za-z0-9_-]{1,64})\.json$#', $path, $m ) ) {
			return array( 'template', $m[1] );
		}
		return array( null, null );
	}

	/**
	 * Structural check of a manifest.
	 *
	 * @return array[] issues: {code, path, message}
	 */
	public static function check_manifest( $m ) {
		$issues = array();
		$bad    = function ( $path, $msg ) use ( &$issues ) {
			$issues[] = array( 'code' => 'E_SCHEMA', 'path' => 'manifest.json' . $path, 'message' => $msg );
		};
		if ( ! is_array( $m ) || Marsos_Bridge_Util::is_list( $m ) ) {
			$bad( '', 'manifest must be an object' );
			return $issues;
		}
		if ( ! isset( $m['format'] ) || 'marsos-site-package' !== $m['format'] ) {
			$bad( '/format', 'format must be "marsos-site-package"' );
		}
		if ( ! isset( $m['formatVersion'] ) || 1 !== $m['formatVersion'] ) {
			$bad( '/formatVersion', 'formatVersion must be 1' );
		}
		if ( isset( $m['packageHash'] ) && null === Marsos_Bridge_Util::hex( $m['packageHash'] ) ) {
			$bad( '/packageHash', 'packageHash must be sha256:<64 hex>' );
		}
		if ( isset( $m['target']['mode'] ) && ! in_array( $m['target']['mode'], array( 'preview', 'final' ), true ) ) {
			$bad( '/target/mode', 'target.mode must be preview or final' );
		}
		if ( ! isset( $m['files'] ) || ! is_array( $m['files'] ) || ! Marsos_Bridge_Util::is_list( $m['files'] ) ) {
			$bad( '/files', 'files must be a list' );
			return $issues;
		}
		$limits = Marsos_Bridge_Capabilities::limits();
		if ( count( $m['files'] ) > $limits['maxParts'] ) {
			$bad( '/files', 'too many files' );
		}
		$seen  = array();
		$total = 0;
		$pages = 0;
		foreach ( $m['files'] as $i => $f ) {
			$p = '/files/' . $i;
			if ( ! is_array( $f ) || ! isset( $f['path'], $f['sha256'], $f['bytes'] ) ) {
				$bad( $p, 'each file needs path, sha256 and bytes' );
				continue;
			}
			list( $kind, ) = self::path_kind( $f['path'] );
			if ( null === $kind ) {
				$bad( $p . '/path', 'path is not allowed: ' . substr( (string) $f['path'], 0, 80 ) );
			} elseif ( 'page' === $kind ) {
				++$pages;
			}
			if ( isset( $seen[ $f['path'] ] ) ) {
				$bad( $p . '/path', 'duplicate path' );
			}
			$seen[ $f['path'] ] = true;
			if ( null === Marsos_Bridge_Util::hex( $f['sha256'] ) ) {
				$bad( $p . '/sha256', 'sha256 must be sha256:<64 hex>' );
			}
			if ( ! is_int( $f['bytes'] ) || $f['bytes'] < 0 ) {
				$bad( $p . '/bytes', 'bytes must be a non-negative integer' );
			} else {
				$total += $f['bytes'];
			}
		}
		if ( $total > $limits['maxPackageBytes'] ) {
			$bad( '/files', 'package is larger than ' . $limits['maxPackageBytes'] . ' bytes' );
		}
		if ( $pages > $limits['maxPages'] ) {
			$bad( '/files', 'more than ' . $limits['maxPages'] . ' pages' );
		}
		return $issues;
	}

	/** @return array|null the manifest file entry for a path. */
	public static function manifest_file( $job, $path ) {
		foreach ( $job['manifest']['files'] as $i => $f ) {
			if ( $f['path'] === $path ) {
				$f['index'] = $i;
				return $f;
			}
		}
		return null;
	}

	/** @return array {received:[], missing:[]} */
	public static function status( $job ) {
		$received = array();
		$missing  = array();
		foreach ( $job['manifest']['files'] as $i => $f ) {
			$part = Marsos_Bridge_Jobs::get_meta( $job['postId'], '_marsos_part_' . $i );
			if ( ! empty( $part['done'] ) ) {
				$received[] = $f['path'];
			} else {
				$missing[] = $f['path'];
			}
		}
		return array( 'received' => $received, 'missing' => $missing );
	}

	public static function receive_part( $job, $body ) {
		foreach ( array( 'path', 'sha256', 'content' ) as $k ) {
			if ( ! isset( $body[ $k ] ) || ! is_string( $body[ $k ] ) ) {
				throw new Marsos_Bridge_Error( 'E_SCHEMA', 'part needs a string ' . $k, 422 );
			}
		}
		if ( ! isset( $body['chunk'], $body['chunks'] ) || ! is_int( $body['chunk'] ) || ! is_int( $body['chunks'] ) || $body['chunks'] < 1 || $body['chunks'] > 1000 || $body['chunk'] < 0 || $body['chunk'] >= $body['chunks'] ) {
			throw new Marsos_Bridge_Error( 'E_SCHEMA', 'chunk and chunks must be integers with 0 <= chunk < chunks <= 1000', 422 );
		}
		$entry = self::manifest_file( $job, $body['path'] );
		if ( null === $entry ) {
			throw new Marsos_Bridge_Error( 'E_SCHEMA', 'path is not in the manifest', 422, array( 'path' => $body['path'] ) );
		}
		$want = Marsos_Bridge_Util::hex( $entry['sha256'] );
		if ( Marsos_Bridge_Util::hex( $body['sha256'] ) !== $want ) {
			throw new Marsos_Bridge_Error( 'E_PART_HASH', 'sha256 does not match the manifest', 422, array( 'path' => $body['path'] ) );
		}
		$meta_key = '_marsos_part_' . $entry['index'];
		$part     = Marsos_Bridge_Jobs::get_meta( $job['postId'], $meta_key );
		if ( ! empty( $part['done'] ) ) {
			return self::status( $job ); // Already stored with the same hash: no-op.
		}

		$limits = Marsos_Bridge_Capabilities::limits();
		$raw    = base64_decode( $body['content'], true );
		if ( false === $raw ) {
			throw new Marsos_Bridge_Error( 'E_SCHEMA', 'content is not valid base64', 422 );
		}
		if ( strlen( $raw ) > $limits['maxPartBytes'] ) {
			throw new Marsos_Bridge_Error( 'E_PART_SIZE', 'chunk is larger than maxPartBytes', 413 );
		}
		if ( empty( $part ) || (int) $part['total'] !== $body['chunks'] ) {
			$part = array( 'path' => $body['path'], 'total' => $body['chunks'], 'chunks' => array(), 'done' => false );
		}
		$part['chunks'][ (string) $body['chunk'] ] = $body['content'];

		if ( count( $part['chunks'] ) === (int) $part['total'] ) {
			$all = '';
			for ( $i = 0; $i < $part['total']; $i++ ) {
				$all .= base64_decode( $part['chunks'][ (string) $i ], true );
			}
			if ( strlen( $all ) !== (int) $entry['bytes'] || hash( 'sha256', $all ) !== $want ) {
				Marsos_Bridge_Jobs::set_meta( $job['postId'], $meta_key, array() );
				throw new Marsos_Bridge_Error( 'E_PART_HASH', 'assembled file does not match the manifest sha256 or size', 422, array( 'path' => $body['path'] ) );
			}
			if ( ! preg_match( '//u', $all ) ) {
				throw new Marsos_Bridge_Error( 'E_SCHEMA', 'file is not valid UTF-8', 422, array( 'path' => $body['path'] ) );
			}
			$part = array( 'path' => $body['path'], 'total' => $part['total'], 'done' => true, 'content' => $all );
		}
		Marsos_Bridge_Jobs::set_meta( $job['postId'], $meta_key, $part );
		return self::status( $job );
	}

	/** @return string raw file content. */
	public static function file( $job, $path ) {
		$entry = self::manifest_file( $job, $path );
		if ( null === $entry ) {
			return '';
		}
		$part = Marsos_Bridge_Jobs::get_meta( $job['postId'], '_marsos_part_' . $entry['index'] );
		return isset( $part['content'] ) ? (string) $part['content'] : '';
	}

	/** @return array decoded JSON of a package file, or array() when absent. */
	public static function json_file( $job, $path ) {
		return Marsos_Bridge_Util::decode_array( self::file( $job, $path ) );
	}

	/** @return string[] package paths of a kind. */
	public static function paths_of( $job, $kind ) {
		$out = array();
		foreach ( $job['manifest']['files'] as $f ) {
			list( $k, ) = self::path_kind( $f['path'] );
			if ( $k === $kind ) {
				$out[] = $f['path'];
			}
		}
		return $out;
	}

	public static function has( $job, $path ) {
		return null !== self::manifest_file( $job, $path );
	}
}
