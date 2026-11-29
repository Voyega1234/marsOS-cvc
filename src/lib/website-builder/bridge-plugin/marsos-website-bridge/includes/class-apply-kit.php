<?php
/**
 * Unit 2: kit merge and save through Kit::save (ELEMENTOR_ENGINE_SPEC section 4).
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Apply_Kit {

	public static function kit_id() {
		if ( ! Marsos_Bridge_Capabilities::elementor_active() ) {
			return 0;
		}
		try {
			return (int) \Elementor\Plugin::$instance->kits_manager->get_active_id();
		} catch ( Throwable $t ) {
			return 0;
		}
	}

	/**
	 * Drop Elementor's per-request copy of the kit document.
	 *
	 * Elementor caches the kit document together with its parsed settings. After the kit meta changes,
	 * that copy still lists the old globals, so a page stylesheet built later in the same request loses
	 * every rule that points at a global added by this import. Re-reading the document replaces the copy.
	 */
	public static function refresh_document() {
		$id = self::kit_id();
		if ( $id < 1 ) {
			return;
		}
		try {
			\Elementor\Plugin::$instance->documents->get( $id, false );
		} catch ( Throwable $t ) {
			return;
		}
	}

	/**
	 * Ask Elementor itself whether a global resolves, through the lookup its stylesheet builder uses.
	 *
	 * @param string $kind "colors" or "typography".
	 * @param string $id   global id.
	 * @return bool
	 */
	public static function global_resolves( $kind, $id ) {
		try {
			$data = \Elementor\Plugin::$instance->data_manager_v2->run( 'globals/' . $kind . '?id=' . $id );
		} catch ( Throwable $t ) {
			return false;
		}
		return is_array( $data ) && ! empty( $data['value'] );
	}

	/** @return array raw stored kit settings (no defaults filled in). */
	public static function raw_settings() {
		$id = self::kit_id();
		if ( $id < 1 ) {
			return array();
		}
		$raw = get_post_meta( $id, '_elementor_page_settings', true );
		return is_array( $raw ) ? $raw : Marsos_Bridge_Util::decode_array( $raw );
	}

	public static function current_hash() {
		return Marsos_Bridge_Util::hash_canonical( self::raw_settings() );
	}

	/**
	 * Merge a delta into the current settings.
	 *
	 * @return array array(merged, changedKeys, warnings)
	 */
	public static function merge( $current, $delta ) {
		$a        = Marsos_Bridge_Sanitizer::allowlist();
		$changed  = array();
		$warnings = array();
		foreach ( $delta as $key => $value ) {
			if ( in_array( $key, $a['kit']['neverWritten'], true ) ) {
				continue;
			}
			if ( 0 === strpos( (string) $key, 'hello_header_' ) || 0 === strpos( (string) $key, 'hello_footer_' ) ) {
				$warnings[] = array( 'code' => 'W_P1_SKIPPED', 'message' => $key . ' is not applied by this bridge version' );
				continue;
			}
			if ( in_array( $key, $a['kit']['itemKeys'], true ) ) {
				$list = isset( $current[ $key ] ) && is_array( $current[ $key ] ) ? $current[ $key ] : array();
				$is_system = 0 === strpos( $key, 'system_' );
				// A kit that never saved its system list stores nothing, so Elementor would print no variables: take the package list whole.
				$was_empty = empty( $list );
				foreach ( $value as $item ) {
					$found = false;
					foreach ( $list as $i => $existing ) {
						if ( is_array( $existing ) && isset( $existing['_id'] ) && $existing['_id'] === $item['_id'] ) {
							$list[ $i ] = array_merge( $existing, $item );
							$found      = true;
							break;
						}
					}
					if ( ! $found && ( ! $is_system || $was_empty ) ) {
						$list[] = $item; // System items are only added when the kit stored none (real WP behaviour); custom items are upserted.
					}
				}
				$current[ $key ] = array_values( $list );
				$changed[]       = $key;
				continue;
			}
			$current[ $key ] = $value;
			$changed[]       = $key;
		}
		return array( $current, $changed, $warnings );
	}

	/**
	 * Apply the kit delta. Saves through Kit::save so Elementor's tab hooks run.
	 *
	 * @throws Marsos_Bridge_Error
	 */
	public static function apply( &$job, $delta ) {
		$kit = \Elementor\Plugin::$instance->kits_manager->get_active_kit();
		if ( ! $kit || ! $kit->get_id() ) {
			throw new Marsos_Bridge_Error( 'E_INTERNAL', 'No active Elementor kit.', 500 );
		}
		list( $merged, $changed, $warnings ) = self::merge( self::raw_settings(), $delta );
		$ok = $kit->save( array( 'settings' => $merged ) );
		if ( ! $ok ) {
			throw new Marsos_Bridge_Error( 'E_INTERNAL', 'Elementor refused the kit save.', 500 );
		}
		self::refresh_document();
		$job['report']['kit'] = array( 'id' => (int) $kit->get_id(), 'changedKeys' => $changed );
		foreach ( $warnings as $w ) {
			$job['report']['warnings'][] = $w;
		}
		$job['touched']['kit'] = (int) $kit->get_id();
	}

	/**
	 * Read back the stored kit and compare it with the delta.
	 *
	 * @return string|null error text, or null when equal.
	 */
	public static function verify( $delta ) {
		$a      = Marsos_Bridge_Sanitizer::allowlist();
		$stored = self::raw_settings();
		foreach ( $delta as $key => $value ) {
			if ( in_array( $key, $a['kit']['neverWritten'], true ) || 0 === strpos( (string) $key, 'hello_' ) ) {
				continue;
			}
			if ( in_array( $key, $a['kit']['itemKeys'], true ) ) {
				$list = isset( $stored[ $key ] ) && is_array( $stored[ $key ] ) ? $stored[ $key ] : array();
				foreach ( $value as $item ) {
					$match = null;
					foreach ( $list as $existing ) {
						if ( is_array( $existing ) && isset( $existing['_id'] ) && $existing['_id'] === $item['_id'] ) {
							$match = $existing;
							break;
						}
					}
					if ( null === $match ) {
						if ( 0 === strpos( $key, 'system_' ) ) {
							continue;
						}
						return '/' . $key . ' item ' . $item['_id'] . ' is missing';
					}
					$d = Marsos_Bridge_Util::subset_diff( $item, $match, '/' . $key . '/' . $item['_id'] );
					if ( null !== $d ) {
						return $d;
					}
				}
				continue;
			}
			if ( in_array( $key, array( 'site_logo', 'site_favicon' ), true ) ) {
				continue; // Elementor re-writes media arrays (adds size keys); the option writes are checked elsewhere.
			}
			if ( ! array_key_exists( $key, $stored ) ) {
				return '/' . $key;
			}
			$d = Marsos_Bridge_Util::subset_diff( $value, $stored[ $key ], '/' . $key );
			if ( null !== $d ) {
				return $d;
			}
		}
		return null;
	}

	/** @return string[] ids of custom/system global items in the stored kit. */
	public static function stored_global_ids() {
		$s   = self::raw_settings();
		// Elementor always resolves these four system ids, even when the kit never saved them.
		$ids = array( 'colors' => array( 'primary', 'secondary', 'text', 'accent' ), 'typography' => array( 'primary', 'secondary', 'text', 'accent' ) );
		foreach ( array( 'system_colors', 'custom_colors' ) as $k ) {
			if ( isset( $s[ $k ] ) && is_array( $s[ $k ] ) ) {
				foreach ( $s[ $k ] as $i ) {
					if ( isset( $i['_id'] ) ) {
						$ids['colors'][] = (string) $i['_id'];
					}
				}
			}
		}
		foreach ( array( 'system_typography', 'custom_typography' ) as $k ) {
			if ( isset( $s[ $k ] ) && is_array( $s[ $k ] ) ) {
				foreach ( $s[ $k ] as $i ) {
					if ( isset( $i['_id'] ) ) {
						$ids['typography'][] = (string) $i['_id'];
					}
				}
			}
		}
		return $ids;
	}
}
