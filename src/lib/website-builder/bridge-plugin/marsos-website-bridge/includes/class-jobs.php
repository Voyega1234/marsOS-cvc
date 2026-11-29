<?php
/**
 * Job storage (custom post type), single-job lock and log (BRIDGE_API sections 1.2, 2.3).
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Jobs {

	const LEASE        = 120;
	const LOG_MAX      = 500;
	const KEEP_DONE    = 3;
	const KEEP_OTHER   = 3;
	const TERMINAL     = array( 'done', 'failed', 'rolled_back', 'cancelled' );
	const STEP_STATES  = array( 'validating', 'snapshotting', 'applying', 'verifying', 'rolling_back' );

	public static function is_terminal( $state ) {
		return in_array( $state, self::TERMINAL, true );
	}

	/* ---------- lock ---------- */

	/** @return array|null active lock, or null when absent or expired. */
	public static function current_lock() {
		$l = get_option( Marsos_Bridge_Plugin::LOCK_OPT, null );
		if ( ! is_array( $l ) || empty( $l['jobId'] ) ) {
			return null;
		}
		if ( (int) $l['expiresAt'] < time() ) {
			return null;
		}
		return $l;
	}

	public static function acquire_lock( $job_id, $kind ) {
		$l = self::current_lock();
		if ( null !== $l && $l['jobId'] !== $job_id ) {
			throw new Marsos_Bridge_Error( 'E_JOB_ACTIVE', 'Another import or rollback is active.', 409, array( 'jobId' => $l['jobId'] ) );
		}
		self::write_lock( $job_id, $kind );
	}

	private static function write_lock( $job_id, $kind ) {
		$v = array(
			'jobId'     => $job_id,
			'kind'      => $kind,
			'expiresAt' => time() + self::LEASE,
		);
		if ( false === get_option( Marsos_Bridge_Plugin::LOCK_OPT, false ) ) {
			add_option( Marsos_Bridge_Plugin::LOCK_OPT, $v, '', 'no' );
		} else {
			update_option( Marsos_Bridge_Plugin::LOCK_OPT, $v, false );
		}
	}

	public static function renew_lock( $job ) {
		self::write_lock( $job['jobId'], $job['kind'] );
	}

	public static function release_lock( $job_id ) {
		$l = get_option( Marsos_Bridge_Plugin::LOCK_OPT, null );
		if ( is_array( $l ) && isset( $l['jobId'] ) && $l['jobId'] === $job_id ) {
			delete_option( Marsos_Bridge_Plugin::LOCK_OPT );
		}
	}

	/* ---------- storage ---------- */

	public static function create( $kind, $mode, $manifest, $force ) {
		$job_id  = bin2hex( random_bytes( 16 ) );
		$post_id = wp_insert_post(
			array(
				'post_type'   => Marsos_Bridge_Plugin::CPT,
				'post_status' => 'publish',
				'post_title'  => $kind . ' ' . $job_id,
				'post_name'   => $job_id,
			),
			true
		);
		if ( is_wp_error( $post_id ) ) {
			throw new Marsos_Bridge_Error( 'E_INTERNAL', 'Could not create the job.', 500 );
		}
		$job = array(
			'jobId'       => $job_id,
			'postId'      => (int) $post_id,
			'kind'        => $kind,
			'mode'        => $mode,
			'force'       => (bool) $force,
			'state'       => 'receiving',
			'manifest'    => $manifest,
			'packageHash' => isset( $manifest['packageHash'] ) ? $manifest['packageHash'] : null,
			'startedAt'   => Marsos_Bridge_Util::now(),
			'updatedAt'   => Marsos_Bridge_Util::now(),
			'finishedAt'  => null,
			'cursor'      => 0,
			'units'       => array(),
			'applied'     => array(),
			'touched'     => array(),
			'created'     => array(),
			'snapKeys'    => array(),
			'log'         => array(),
			'error'       => null,
			'rollbackError' => null,
			'finalState'  => null,
			'report'      => array(
				'pages'       => array(),
				'kit'         => null,
				'menus'       => array(),
				'seo'         => array( 'written' => 0, 'skipped' => 0 ),
				'unpublished' => array(),
				'mediaTouched' => array(),
				'warnings'    => array(),
			),
		);
		self::save( $job );
		return $job;
	}

	public static function save( &$job ) {
		$job['updatedAt'] = Marsos_Bridge_Util::now();
		update_post_meta( $job['postId'], '_marsos_job', wp_slash( wp_json_encode( $job, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) ) );
	}

	/** @throws Marsos_Bridge_Error E_JOB_NOT_FOUND */
	public static function load( $job_id ) {
		$posts = get_posts(
			array(
				'post_type'        => Marsos_Bridge_Plugin::CPT,
				'name'             => $job_id,
				'post_status'      => 'any',
				'numberposts'      => 1,
				'suppress_filters' => true,
			)
		);
		if ( empty( $posts ) ) {
			throw new Marsos_Bridge_Error( 'E_JOB_NOT_FOUND', 'Unknown job.', 404 );
		}
		$job = Marsos_Bridge_Util::decode_array( get_post_meta( $posts[0]->ID, '_marsos_job', true ) );
		if ( empty( $job ) ) {
			throw new Marsos_Bridge_Error( 'E_JOB_NOT_FOUND', 'Unknown job.', 404 );
		}
		$job['postId'] = (int) $posts[0]->ID;
		return $job;
	}

	/** @return array[] jobs, newest first. */
	public static function all( $limit = 50 ) {
		$posts = get_posts(
			array(
				'post_type'        => Marsos_Bridge_Plugin::CPT,
				'post_status'      => 'any',
				'numberposts'      => $limit,
				'orderby'          => 'ID',
				'order'            => 'DESC',
				'suppress_filters' => true,
			)
		);
		$out = array();
		foreach ( $posts as $p ) {
			$job = Marsos_Bridge_Util::decode_array( get_post_meta( $p->ID, '_marsos_job', true ) );
			if ( ! empty( $job ) ) {
				$job['postId'] = (int) $p->ID;
				$out[]         = $job;
			}
		}
		return $out;
	}

	public static function log( &$job, $line ) {
		$job['log'][] = gmdate( 'H:i:s' ) . ' ' . $line;
		if ( count( $job['log'] ) > self::LOG_MAX ) {
			$job['log'] = array_slice( $job['log'], -self::LOG_MAX );
		}
	}

	/** Delete old terminal jobs (and their snapshots): keep the last 3 done imports and 3 other terminal jobs. */
	public static function prune() {
		$done  = 0;
		$other = 0;
		foreach ( self::all( 200 ) as $job ) {
			if ( ! self::is_terminal( $job['state'] ) ) {
				continue;
			}
			if ( 'done' === $job['state'] ) {
				++$done;
				$drop = $done > self::KEEP_DONE;
			} else {
				++$other;
				$drop = $other > self::KEEP_OTHER;
			}
			if ( $drop ) {
				wp_delete_post( $job['postId'], true );
			}
		}
	}

	/* ---------- snapshots and parts live in job post meta ---------- */

	public static function set_meta( $post_id, $key, $value ) {
		update_post_meta( $post_id, $key, wp_slash( wp_json_encode( $value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) ) );
	}

	public static function get_meta( $post_id, $key ) {
		return Marsos_Bridge_Util::decode_array( get_post_meta( $post_id, $key, true ) );
	}

	/* ---------- public view ---------- */

	public static function progress( $job ) {
		return array(
			'done'  => (int) $job['cursor'],
			'total' => count( $job['units'] ),
			'unit'  => isset( $job['units'][ $job['cursor'] ] ) ? $job['units'][ $job['cursor'] ] : null,
		);
	}

	public static function view( $job ) {
		return array(
			'jobId'         => $job['jobId'],
			'kind'          => $job['kind'],
			'mode'          => $job['mode'],
			'state'         => $job['state'],
			'progress'      => self::progress( $job ),
			'packageHash'   => $job['packageHash'],
			'startedAt'     => $job['startedAt'],
			'updatedAt'     => $job['updatedAt'],
			'log'           => array_slice( $job['log'], -50 ),
			'error'         => $job['error'],
			'rollbackError' => $job['rollbackError'],
			'report'        => self::is_terminal( $job['state'] ) ? $job['report'] : null,
		);
	}
}
