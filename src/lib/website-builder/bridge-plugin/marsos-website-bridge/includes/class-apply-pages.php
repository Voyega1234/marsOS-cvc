<?php
/**
 * Units 6, 7, 9: pages through Document::save, unpublish, CSS regeneration.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Apply_Pages {

	/** @return WP_Post|null page carrying _marsos_page_id = $mid. */
	public static function find( $mid ) {
		$posts = get_posts(
			array(
				'post_type'        => 'page',
				'post_status'      => 'any',
				'meta_key'         => '_marsos_page_id', // phpcs:ignore WordPress.DB.SlowDBQuery
				'meta_value'       => $mid, // phpcs:ignore WordPress.DB.SlowDBQuery
				'numberposts'      => 1,
				'suppress_filters' => true,
			)
		);
		return empty( $posts ) ? null : $posts[0];
	}

	/** @return WP_Post[] every page the bridge manages. */
	public static function all_managed() {
		return get_posts(
			array(
				'post_type'        => 'page',
				'post_status'      => 'any',
				'meta_key'         => '_marsos_page_id', // phpcs:ignore WordPress.DB.SlowDBQuery
				'numberposts'      => 500,
				'suppress_filters' => true,
			)
		);
	}

	public static function stored_data( $id ) {
		return Marsos_Bridge_Util::decode_array( get_post_meta( $id, '_elementor_data', true ) );
	}

	public static function stored_settings( $id ) {
		$s = get_post_meta( $id, '_elementor_page_settings', true );
		return is_array( $s ) ? $s : Marsos_Bridge_Util::decode_array( $s );
	}

	/** Drift hash: canonical form of the decoded stored data and page settings. */
	public static function current_hash( $id ) {
		return Marsos_Bridge_Util::hash_canonical(
			array(
				'data'     => self::stored_data( $id ),
				'settings' => self::stored_settings( $id ),
			)
		);
	}

	/** @throws Marsos_Bridge_Error */
	public static function apply_page( &$job, $mid, $page ) {
		$existing = self::find( $mid );
		$fields   = array(
			'post_type'   => 'page',
			'post_title'  => $page['title'],
			'post_name'   => $page['slug'],
			'post_status' => $page['status'],
		);
		if ( $existing ) {
			$fields['ID'] = $existing->ID;
			$id           = wp_update_post( wp_slash( $fields ), true );
			$action       = 'updated';
		} else {
			$id     = wp_insert_post( wp_slash( $fields ), true );
			$action = 'created';
		}
		if ( is_wp_error( $id ) || ! $id ) {
			throw new Marsos_Bridge_Error( 'E_INTERNAL', 'Could not write the page ' . $mid . '.', 500 );
		}
		$id = (int) $id;
		if ( 'created' === $action ) {
			update_post_meta( $id, '_marsos_page_id', $mid );
			$job['created'][] = $id;
			Marsos_Bridge_Snapshot::set_created_id( $job, $mid, $id );
		}

		$doc = \Elementor\Plugin::$instance->documents->get( $id, false );
		if ( ! $doc ) {
			throw new Marsos_Bridge_Error( 'E_INTERNAL', 'Elementor has no document for page ' . $mid . '.', 500 );
		}
		$doc->set_is_built_with_elementor( true );
		$settings             = isset( $page['pageSettings'] ) && is_array( $page['pageSettings'] ) ? $page['pageSettings'] : array();
		$settings['template'] = $page['template'];
		$ok                   = $doc->save(
			array(
				'elements' => $page['elementorData'],
				'settings' => $settings,
			)
		);
		if ( ! $ok ) {
			throw new Marsos_Bridge_Error( 'E_INTERNAL', 'Elementor refused to save page ' . $mid . '.', 500 );
		}
		update_post_meta( $id, '_marsos_last_job', $job['jobId'] );
		if ( ! isset( $job['touched']['pages'] ) ) {
			$job['touched']['pages'] = array();
		}
		$job['touched']['pages'][ $mid ] = array( 'wpId' => $id, 'action' => $action );
		Marsos_Bridge_Jobs::log( $job, 'page ' . $mid . ' ' . $action . ' as ' . $id );
	}

	/** Unit 7. */
	public static function unpublish( &$job, $present_ids ) {
		foreach ( self::all_managed() as $p ) {
			$mid = (string) get_post_meta( $p->ID, '_marsos_page_id', true );
			if ( in_array( $mid, $present_ids, true ) || 'draft' === $p->post_status || 'trash' === $p->post_status ) {
				continue;
			}
			wp_update_post( array( 'ID' => $p->ID, 'post_status' => 'draft' ) );
			$job['report']['unpublished'][] = (int) $p->ID;
		}
	}

	/**
	 * Rebuilds one Elementor stylesheet and checks the result can be read.
	 *
	 * Elementor records "file" in its meta even when the write did not reach the disk, and a front-end
	 * request then links a stylesheet that does not exist. One repair attempt: drop the meta and any
	 * leftover file, then build again.
	 *
	 * @return bool False when Elementor says a file exists but it cannot be read.
	 */
	public static function rebuild_css( $id ) {
		$id = (int) $id;
		if ( $id <= 0 ) {
			return true;
		}
		for ( $attempt = 0; $attempt < 2; $attempt++ ) {
			$css = new \Elementor\Core\Files\CSS\Post( $id );
			$css->update();
			if ( self::css_readable( $id ) ) {
				return true;
			}
			$path = $css->get_path();
			if ( is_string( $path ) && '' !== $path ) {
				@unlink( $path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
			}
			delete_post_meta( $id, '_elementor_css' );
			clearstatcache();
		}
		return false;
	}

	/** True unless Elementor's meta says "file" and that file is missing or empty. */
	public static function css_readable( $id ) {
		$meta = get_post_meta( (int) $id, '_elementor_css', true );
		if ( ! is_array( $meta ) || ! isset( $meta['status'] ) || 'file' !== $meta['status'] ) {
			return true;
		}
		$css  = new \Elementor\Core\Files\CSS\Post( (int) $id );
		$path = $css->get_path();
		clearstatcache();
		return is_string( $path ) && is_file( $path ) && (int) @filesize( $path ) > 0; // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
	}

	/**
	 * Unit 9. The kit stylesheet is rebuilt on every import, touched or not: pages depend on its
	 * global variables, and an earlier cache clear may have removed the file.
	 */
	public static function regenerate_css( &$job ) {
		// Kit first and from a fresh kit document: page rules that point at globals are resolved against it.
		Marsos_Bridge_Apply_Kit::refresh_document();
		$ids    = array();
		$kit_id = Marsos_Bridge_Apply_Kit::kit_id();
		if ( $kit_id ) {
			$ids[] = $kit_id;
		}
		if ( ! empty( $job['touched']['pages'] ) ) {
			foreach ( $job['touched']['pages'] as $row ) {
				$ids[] = (int) $row['wpId'];
			}
		}
		foreach ( array_unique( $ids ) as $id ) {
			self::rebuild_css( $id );
		}
	}
}
