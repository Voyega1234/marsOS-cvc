<?php
/**
 * Snapshots of everything the plan will touch (BRIDGE_API section 6.2).
 * One job meta row per object: _marsos_snap_<objectKey>, raw stored values.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Snapshot {

	/** Post meta captured raw for a page. */
	const POST_META = array(
		'_elementor_data',
		'_elementor_page_settings',
		'_elementor_edit_mode',
		'_elementor_template_type',
		'_elementor_version',
		'_wp_page_template',
		'_marsos_page_id',
		'_marsos_pushed_sha256',
		'_marsos_last_job',
		// Yoast fields written by the seo unit (same list as Marsos_Bridge_Apply_Seo::meta_keys()).
		'_yoast_wpseo_title',
		'_yoast_wpseo_metadesc',
		'_yoast_wpseo_focuskw',
		'_yoast_wpseo_meta-robots-noindex',
		'_yoast_wpseo_canonical',
		'_yoast_wpseo_opengraph-image',
		'_yoast_wpseo_opengraph-image-id',
	);

	/** Derived caches deleted after a restore (Elementor rebuilds them). */
	const DERIVED_META = array( '_elementor_css', '_elementor_element_cache' );

	const KIT_META = array( '_elementor_page_settings', '_elementor_data', '_marsos_pushed_sha256' );

	const POST_FIELDS = array( 'post_title', 'post_name', 'post_status', 'post_parent', 'menu_order', 'post_content', 'post_excerpt' );

	public static function key_name( $object_key ) {
		return '_marsos_snap_' . $object_key;
	}

	private static function store( &$job, $object_key, $data ) {
		Marsos_Bridge_Jobs::set_meta( $job['postId'], self::key_name( $object_key ), $data );
		if ( ! in_array( $object_key, $job['snapKeys'], true ) ) {
			$job['snapKeys'][] = $object_key;
		}
	}

	public static function load( $job, $object_key ) {
		return Marsos_Bridge_Jobs::get_meta( $job['postId'], self::key_name( $object_key ) );
	}

	private static function capture_meta( $post_id, $keys ) {
		$meta   = array();
		$absent = array();
		foreach ( $keys as $k ) {
			if ( metadata_exists( 'post', $post_id, $k ) ) {
				$meta[ $k ] = get_post_meta( $post_id, $k, true );
			} else {
				$absent[] = $k;
			}
		}
		return array( $meta, $absent );
	}

	/** Existing page or unpublish target. */
	public static function post( &$job, $post_id ) {
		$p = get_post( $post_id );
		if ( ! $p ) {
			return;
		}
		$fields = array();
		foreach ( self::POST_FIELDS as $f ) {
			$fields[ $f ] = $p->$f;
		}
		list( $meta, $absent ) = self::capture_meta( $post_id, self::POST_META );
		self::store(
			$job,
			'post:' . $post_id,
			array(
				'existed'       => true,
				'post'          => $fields,
				'meta'          => $meta,
				'absent'        => $absent,
				'postHashAfter' => null,
			)
		);
	}

	/** A page that does not exist yet. The created id is filled in by the apply step. */
	public static function new_page( &$job, $marsos_page_id ) {
		self::store( $job, 'post:new:' . $marsos_page_id, array( 'existed' => false, 'wpId' => 0 ) );
	}

	public static function set_created_id( &$job, $marsos_page_id, $wp_id ) {
		self::store( $job, 'post:new:' . $marsos_page_id, array( 'existed' => false, 'wpId' => (int) $wp_id ) );
	}

	public static function kit( &$job, $kit_id ) {
		list( $meta, $absent ) = self::capture_meta( $kit_id, self::KIT_META );
		self::store(
			$job,
			'kit:' . $kit_id,
			array(
				'existed' => true,
				'meta'    => $meta,
				'absent'  => $absent,
			)
		);
	}

	public static function options( &$job ) {
		$a    = Marsos_Bridge_Sanitizer::allowlist();
		$opts = array();
		$abs  = array();
		foreach ( $a['kit']['optionKeys'] as $k ) {
			$v = get_option( $k, '__marsos_absent__' );
			if ( '__marsos_absent__' === $v ) {
				$abs[] = $k;
			} else {
				$opts[ $k ] = $v;
			}
		}
		self::store(
			$job,
			'options',
			array(
				'options'    => $opts,
				'absent'     => $abs,
				'customLogo' => get_theme_mod( 'custom_logo', null ),
			)
		);
	}

	public static function attachment( &$job, $att_id ) {
		$alt_exists = metadata_exists( 'post', $att_id, '_wp_attachment_image_alt' );
		$sha_exists = metadata_exists( 'post', $att_id, '_marsos_asset_sha256' );
		self::store(
			$job,
			'attachment:' . $att_id,
			array(
				'alt'       => $alt_exists ? get_post_meta( $att_id, '_wp_attachment_image_alt', true ) : null,
				'altExists' => $alt_exists,
				'sha'       => $sha_exists ? get_post_meta( $att_id, '_marsos_asset_sha256', true ) : null,
				'shaExists' => $sha_exists,
			)
		);
	}

	public static function mark_hash_after( $job, $object_key, $hash ) {
		$s = self::load( $job, $object_key );
		if ( ! empty( $s ) ) {
			$s['postHashAfter'] = $hash;
			Marsos_Bridge_Jobs::set_meta( $job['postId'], self::key_name( $object_key ), $s );
		}
	}
}
