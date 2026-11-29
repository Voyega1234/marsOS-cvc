<?php
/**
 * Hand-written structural validation of every package file. No eval, no dynamic code.
 * Every function returns a list of issues: {code, path, pointer, message}.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Marsos_Bridge_Validator {

	const MAX_NODES    = 1200;
	const MAX_DEPTH    = 8;
	const MAX_CHILDREN = 40;
	const MAX_PAGE     = 2097152;

	private static function add( &$issues, $code, $path, $pointer, $msg ) {
		$issues[] = array(
			'code'    => $code,
			'path'    => $path,
			'pointer' => $pointer,
			'message' => $msg,
		);
	}

	private static function seg( $s ) {
		return str_replace( array( '~', '/' ), array( '~0', '~1' ), (string) $s );
	}

	/* =====================================================================
	 * Context: ids that pages may reference.
	 * ===================================================================== */

	/**
	 * @param array $design_system Decoded design-system.json (may be empty).
	 * @param array $assets_index  Decoded assets/index.json (may be empty).
	 * @return array {colors:[ids], typography:[ids], assets:[assetIds]}
	 */
	public static function context( $design_system, $assets_index ) {
		$a      = Marsos_Bridge_Sanitizer::allowlist();
		$colors = $a['globalIds'];
		$typo   = $a['globalIds'];

		$delta = self::kit_settings( $design_system );
		foreach ( array( 'custom_colors' => 'colors', 'system_colors' => 'colors', 'custom_typography' => 'typo', 'system_typography' => 'typo' ) as $key => $target ) {
			if ( isset( $delta[ $key ] ) && is_array( $delta[ $key ] ) ) {
				foreach ( $delta[ $key ] as $item ) {
					if ( is_array( $item ) && isset( $item['_id'] ) && is_string( $item['_id'] ) ) {
						if ( 'colors' === $target ) {
							$colors[] = $item['_id'];
						} else {
							$typo[] = $item['_id'];
						}
					}
				}
			}
		}
		// Items already present in the site's active kit (kept by the merge).
		$raw = Marsos_Bridge_Apply_Kit::raw_settings();
		foreach ( array( 'custom_colors' => 'colors', 'custom_typography' => 'typo' ) as $key => $target ) {
			if ( isset( $raw[ $key ] ) && is_array( $raw[ $key ] ) ) {
				foreach ( $raw[ $key ] as $item ) {
					if ( is_array( $item ) && isset( $item['_id'] ) ) {
						if ( 'colors' === $target ) {
							$colors[] = (string) $item['_id'];
						} else {
							$typo[] = (string) $item['_id'];
						}
					}
				}
			}
		}

		$assets = array();
		if ( is_array( $assets_index ) ) {
			foreach ( $assets_index as $row ) {
				if ( is_array( $row ) && isset( $row['assetId'] ) ) {
					$assets[] = (string) $row['assetId'];
				}
			}
		}
		return array(
			'colors'     => array_values( array_unique( $colors ) ),
			'typography' => array_values( array_unique( $typo ) ),
			'assets'     => $assets,
		);
	}

	/** @return array the KitDelta settings map of a design-system.json document. */
	public static function kit_settings( $design_system ) {
		if ( ! is_array( $design_system ) || ! isset( $design_system['kit'] ) || ! is_array( $design_system['kit'] ) ) {
			return array();
		}
		$k = $design_system['kit'];
		if ( isset( $k['settings'] ) && is_array( $k['settings'] ) ) {
			return $k['settings'];
		}
		return $k;
	}

	/* =====================================================================
	 * Pages
	 * ===================================================================== */

	public static function validate_page( $page, $path, $ctx ) {
		$issues = array();
		$a      = Marsos_Bridge_Sanitizer::allowlist();
		if ( ! is_array( $page ) || Marsos_Bridge_Util::is_list( $page ) ) {
			self::add( $issues, 'E_SCHEMA', $path, '', 'page file must be a JSON object' );
			return $issues;
		}
		foreach ( array_keys( $page ) as $k ) {
			if ( ! in_array( $k, array( 'marsosPageId', 'title', 'slug', 'status', 'template', 'elementorData', 'pageSettings', 'compiledHash' ), true ) ) {
				self::add( $issues, 'E_DISALLOWED_KEY', $path, '/' . self::seg( $k ), 'unknown page key' );
			}
		}
		list( , $file_id ) = Marsos_Bridge_Package::path_kind( $path );
		if ( ! isset( $page['marsosPageId'] ) || $page['marsosPageId'] !== $file_id ) {
			self::add( $issues, 'E_SCHEMA', $path, '/marsosPageId', 'marsosPageId must equal the file name' );
		}
		if ( ! isset( $page['title'] ) || ! is_string( $page['title'] ) || '' === $page['title'] || strlen( $page['title'] ) > 300 ) {
			self::add( $issues, 'E_SCHEMA', $path, '/title', 'title must be a non-empty string up to 300 bytes' );
		} elseif ( null !== Marsos_Bridge_Sanitizer::check( $page['title'], 'plain' ) ) {
			self::add( $issues, 'E_UNSAFE_HTML', $path, '/title', 'title must be plain text' );
		}
		if ( ! isset( $page['slug'] ) || ! is_string( $page['slug'] ) || ! preg_match( '/^[a-z0-9%]+(?:-[a-z0-9%]+)*$/', $page['slug'] ) || strlen( $page['slug'] ) > 200 ) {
			self::add( $issues, 'E_SCHEMA', $path, '/slug', 'slug must be lowercase letters, digits and hyphens' );
		}
		if ( ! isset( $page['status'] ) || ! in_array( $page['status'], array( 'publish', 'draft' ), true ) ) {
			self::add( $issues, 'E_SCHEMA', $path, '/status', 'status must be publish or draft' );
		}
		if ( ! isset( $page['template'] ) || ! in_array( $page['template'], $a['templates'], true ) ) {
			self::add( $issues, 'E_SCHEMA', $path, '/template', 'template is not in the allow-list' );
		}
		if ( isset( $page['pageSettings'] ) ) {
			if ( ! is_array( $page['pageSettings'] ) ) {
				self::add( $issues, 'E_SCHEMA', $path, '/pageSettings', 'pageSettings must be an object' );
			} else {
				foreach ( $page['pageSettings'] as $k => $v ) {
					if ( ! in_array( $k, $a['pageSettings'], true ) ) {
						self::add( $issues, 'E_DISALLOWED_KEY', $path, '/pageSettings/' . self::seg( $k ), 'page setting is not allowed (title, template and status come from the page fields)' );
					}
				}
				self::scan( $page['pageSettings'], $path, '/pageSettings', $issues, 0 );
			}
		}
		if ( ! isset( $page['elementorData'] ) || ! is_array( $page['elementorData'] ) || ! Marsos_Bridge_Util::is_list( $page['elementorData'] ) ) {
			self::add( $issues, 'E_SCHEMA', $path, '/elementorData', 'elementorData must be a list of elements' );
			return $issues;
		}
		$state = array( 'nodes' => 0 );
		foreach ( $page['elementorData'] as $i => $el ) {
			self::element( $el, $path, '/elementorData/' . $i, 1, $state, $ctx, $issues );
		}
		if ( $state['nodes'] > self::MAX_NODES ) {
			self::add( $issues, 'E_SCHEMA', $path, '/elementorData', 'more than ' . self::MAX_NODES . ' elements' );
		}
		return $issues;
	}

	private static function element( $el, $path, $ptr, $depth, &$state, $ctx, &$issues ) {
		$a = Marsos_Bridge_Sanitizer::allowlist();
		++$state['nodes'];
		if ( $state['nodes'] > self::MAX_NODES + 1 ) {
			return; // Stop descending; the total is reported once by the caller.
		}
		if ( ! is_array( $el ) || Marsos_Bridge_Util::is_list( $el ) ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr, 'element must be an object' );
			return;
		}
		if ( $depth > self::MAX_DEPTH ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr, 'element tree is deeper than ' . self::MAX_DEPTH );
			return;
		}
		foreach ( array_keys( $el ) as $k ) {
			if ( ! in_array( $k, array( 'id', 'elType', 'isInner', 'widgetType', 'settings', 'elements' ), true ) ) {
				self::add( $issues, 'E_DISALLOWED_KEY', $path, $ptr . '/' . self::seg( $k ), 'unknown element key' );
			}
		}
		if ( ! isset( $el['id'] ) || ! is_string( $el['id'] ) || ! preg_match( '/^[0-9a-f]{7}$/', $el['id'] ) ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr . '/id', 'element id must be 7 lower-case hex characters' );
		}
		$el_type = isset( $el['elType'] ) ? $el['elType'] : null;
		if ( ! in_array( $el_type, $a['elTypes'], true ) ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr . '/elType', 'elType must be container or widget' );
			return;
		}
		if ( isset( $el['isInner'] ) && ! is_bool( $el['isInner'] ) ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr . '/isInner', 'isInner must be a boolean' );
		}
		$spec = null;
		if ( 'container' === $el_type ) {
			if ( isset( $el['widgetType'] ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $ptr . '/widgetType', 'a container has no widgetType' );
			}
			$spec = $a['container'];
		} else {
			$wt = isset( $el['widgetType'] ) ? $el['widgetType'] : null;
			if ( ! is_string( $wt ) || '' === $wt ) {
				self::add( $issues, 'E_SCHEMA', $path, $ptr . '/widgetType', 'a widget needs widgetType' );
				return;
			}
			if ( in_array( $wt, $a['rejectedWidgets'], true ) ) {
				self::add( $issues, 'E_DISALLOWED_WIDGET', $path, $ptr . '/widgetType', 'the ' . $wt . ' widget is not allowed' );
				return;
			}
			if ( ! isset( $a['widgets'][ $wt ] ) ) {
				self::add( $issues, 'E_DISALLOWED_WIDGET', $path, $ptr . '/widgetType', 'unknown widget type' );
				return;
			}
			$spec = $a['widgets'][ $wt ];
		}

		$settings = isset( $el['settings'] ) ? $el['settings'] : array();
		if ( ! is_array( $settings ) || ( ! empty( $settings ) && Marsos_Bridge_Util::is_list( $settings ) ) ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr . '/settings', 'settings must be an object' );
		} else {
			self::settings( $settings, $spec, isset( $wt ) ? $wt : 'container', $path, $ptr . '/settings', $ctx, $issues );
		}

		$children = isset( $el['elements'] ) ? $el['elements'] : array();
		if ( ! is_array( $children ) || ! Marsos_Bridge_Util::is_list( $children ) ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr . '/elements', 'elements must be a list' );
			return;
		}
		$may_nest = 'container' === $el_type || ! empty( $spec['nested'] );
		if ( ! empty( $children ) && ! $may_nest ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr . '/elements', 'this widget cannot have children' );
			return;
		}
		if ( count( $children ) > self::MAX_CHILDREN ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr . '/elements', 'more than ' . self::MAX_CHILDREN . ' children' );
			return;
		}
		foreach ( $children as $i => $child ) {
			self::element( $child, $path, $ptr . '/elements/' . $i, $depth + 1, $state, $ctx, $issues );
		}
	}

	/** Resolves a settings key to its base key, or null when the spec does not allow it. */
	private static function base_key( $key, $spec ) {
		if ( in_array( $key, $spec['keys'], true ) ) {
			return $key;
		}
		$base = preg_replace( '/_(tablet|mobile)$/', '', $key );
		if ( $base !== $key && in_array( $base, $spec['keys'], true ) ) {
			return $base;
		}
		foreach ( $spec['typo'] as $prefix ) {
			if ( preg_match( '/^' . preg_quote( $prefix, '/' ) . '_(typography|font_family|font_size|font_weight|line_height|letter_spacing|text_transform|font_style|text_decoration|word_spacing)(_tablet|_mobile)?$/', $key ) ) {
				return $key;
			}
		}
		return null;
	}

	private static function settings( $settings, $spec, $wt, $path, $ptr, $ctx, &$issues ) {
		$a = Marsos_Bridge_Sanitizer::allowlist();
		foreach ( $settings as $key => $value ) {
			$p = $ptr . '/' . self::seg( $key );
			if ( in_array( $key, $a['forbiddenKeys'], true ) ) {
				self::add( $issues, 'E_DISALLOWED_KEY', $path, $p, $key . ' is not allowed' );
				continue;
			}
			if ( '__globals__' === $key ) {
				self::globals( $value, $spec, $path, $p, $ctx, $issues );
				continue;
			}
			$base = is_string( $key ) ? self::base_key( $key, $spec ) : null;
			if ( null === $base ) {
				self::add( $issues, 'E_DISALLOWED_KEY', $path, $p, 'settings key is not in the allow-list for ' . $wt );
				continue;
			}
			if ( isset( $spec['enum'][ $base ] ) && ! in_array( $value, $spec['enum'][ $base ], true ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $p, 'value is not one of the allowed values' );
				continue;
			}
			if ( 'shortcode' === $wt && 'shortcode' === $key ) {
				self::shortcode( $value, $path, $p, $issues );
				continue;
			}
			if ( isset( $spec['text'][ $base ] ) ) {
				self::text( $value, $spec['text'][ $base ], $path, $p, $issues, 'text' === $base && 'button' === $wt ? 80 : null );
				continue;
			}
			if ( in_array( $base, array( '_element_id' ), true ) && ( ! is_string( $value ) || ( '' !== $value && ! preg_match( '/^[a-z][a-z0-9-]{0,49}$/', $value ) ) ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $p, 'invalid CSS id' );
				continue;
			}
			if ( in_array( $base, array( '_css_classes', 'css_classes' ), true ) && ( ! is_string( $value ) || ( '' !== $value && ! preg_match( '/^[a-z][a-z0-9-]{0,39}(?: [a-z][a-z0-9-]{0,39}){0,9}$/', $value ) ) ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $p, 'invalid CSS class list' );
				continue;
			}
			if ( isset( $spec['repeater'][ $base ] ) ) {
				self::repeater( $value, $spec, $base, $path, $p, $issues );
				continue;
			}
			self::scan( $value, $path, $p, $issues, 0 );
		}
	}

	private static function text( $value, $class, $path, $ptr, &$issues, $max_len = null ) {
		$limits = array( 'plain' => 300, 'inline' => 2000, 'rich' => 20000 );
		$max    = null === $max_len ? $limits[ $class ] : $max_len;
		if ( ! is_string( $value ) ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr, 'text field must be a string' );
			return;
		}
		if ( strlen( $value ) > $max * 4 || ( function_exists( 'mb_strlen' ) ? mb_strlen( $value, 'UTF-8' ) : strlen( $value ) ) > $max ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr, 'text is longer than ' . $max . ' characters' );
			return;
		}
		$err = Marsos_Bridge_Sanitizer::check( $value, $class );
		if ( null !== $err ) {
			self::add( $issues, $err, $path, $ptr, 'text does not match the ' . $class . ' allow-list' );
			return;
		}
		// Links inside inline/rich text must not use unsafe schemes (kses already strips them, so equality holds only for clean text).
		if ( 'plain' !== $class && Marsos_Bridge_Sanitizer::is_unsafe_scheme( $value ) ) {
			self::add( $issues, 'E_UNSAFE_URL', $path, $ptr, 'unsafe URL scheme' );
		}
	}

	private static function shortcode( $value, $path, $ptr, &$issues ) {
		$a = Marsos_Bridge_Sanitizer::allowlist();
		if ( ! is_string( $value ) || ! preg_match( $a['shortcodeRegex'], $value, $m ) ) {
			self::add( $issues, 'E_SHORTCODE', $path, $ptr, 'only [contact-form-7|wpforms|fluentform id="N"] is allowed' );
			return;
		}
		if ( ! Marsos_Bridge_Capabilities::plugin_active( $a['shortcodePlugin'][ $m[1] ] ) ) {
			self::add( $issues, 'E_CAP_PLUGIN', $path, $ptr, $m[1] . ' is not active on this site' );
		}
	}

	private static function repeater( $value, $spec, $base, $path, $ptr, &$issues ) {
		if ( ! is_array( $value ) || ! Marsos_Bridge_Util::is_list( $value ) || count( $value ) < 1 || count( $value ) > 50 ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr, 'repeater needs 1 to 50 items' );
			return;
		}
		$ok_keys = $spec['repeater'][ $base ];
		foreach ( $value as $i => $item ) {
			$ip = $ptr . '/' . $i;
			if ( ! is_array( $item ) || Marsos_Bridge_Util::is_list( $item ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $ip, 'repeater item must be an object' );
				continue;
			}
			foreach ( $item as $k => $v ) {
				if ( ! in_array( $k, $ok_keys, true ) ) {
					self::add( $issues, 'E_DISALLOWED_KEY', $path, $ip . '/' . self::seg( $k ), 'repeater key is not allowed' );
				} elseif ( '_id' === $k ) {
					if ( ! is_string( $v ) || ! preg_match( '/^[0-9a-f]{7}$/', $v ) ) {
						self::add( $issues, 'E_SCHEMA', $path, $ip . '/_id', 'repeater _id must be 7 lower-case hex characters' );
					}
				} elseif ( isset( $spec['rtext'][ $k ] ) ) {
					self::text( $v, $spec['rtext'][ $k ], $path, $ip . '/' . $k, $issues );
				} else {
					self::scan( $v, $path, $ip . '/' . self::seg( $k ), $issues, 0 );
				}
			}
		}
	}

	private static function globals( $value, $spec, $path, $ptr, $ctx, &$issues ) {
		if ( ! is_array( $value ) || ( ! empty( $value ) && Marsos_Bridge_Util::is_list( $value ) ) ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr, '__globals__ must be an object' );
			return;
		}
		foreach ( $value as $k => $ref ) {
			$p = $ptr . '/' . self::seg( $k );
			if ( ! is_string( $k ) || null === self::base_key( $k, $spec ) ) {
				self::add( $issues, 'E_DISALLOWED_KEY', $path, $p, 'global is bound to a key that is not allowed' );
				continue;
			}
			if ( ! is_string( $ref ) || ! preg_match( '#^globals/(colors|typography)\?id=([0-9a-f]{7}|primary|secondary|text|accent)$#', $ref, $m ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $p, 'global reference must look like globals/colors?id=<id>' );
				continue;
			}
			$known = 'colors' === $m[1] ? $ctx['colors'] : $ctx['typography'];
			if ( ! in_array( $m[2], $known, true ) ) {
				self::add( $issues, 'E_GLOBAL_MISSING', $path, $p, 'global ' . $m[2] . ' does not exist in the kit after merge' );
			}
		}
	}

	/** Generic safety scan for values that are not text fields: forbidden keys, URL schemes, markup. */
	private static function scan( $value, $path, $ptr, &$issues, $depth ) {
		$a = Marsos_Bridge_Sanitizer::allowlist();
		if ( $depth > 6 ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr, 'value is nested too deeply' );
			return;
		}
		if ( is_array( $value ) ) {
			foreach ( $value as $k => $v ) {
				$p = $ptr . '/' . self::seg( $k );
				if ( in_array( $k, $a['forbiddenKeys'], true ) ) {
					self::add( $issues, 'E_DISALLOWED_KEY', $path, $p, $k . ' is not allowed' );
					continue;
				}
				if ( 'custom_attributes' === $k && '' !== $v ) {
					self::add( $issues, 'E_DISALLOWED_KEY', $path, $p, 'custom_attributes must be empty' );
					continue;
				}
				if ( 'url' === $k && is_string( $v ) && ! Marsos_Bridge_Sanitizer::is_allowed_url( $v ) ) {
					self::add( $issues, 'E_UNSAFE_URL', $path, $p, 'URL scheme is not allowed' );
					continue;
				}
				self::scan( $v, $path, $p, $issues, $depth + 1 );
			}
			return;
		}
		if ( is_string( $value ) ) {
			if ( Marsos_Bridge_Sanitizer::is_unsafe_scheme( $value ) ) {
				self::add( $issues, 'E_UNSAFE_URL', $path, $ptr, 'javascript:, data: and vbscript: values are not allowed' );
			} elseif ( false !== strpos( $value, '<' ) || false !== strpos( $value, '>' ) ) {
				self::add( $issues, 'E_UNSAFE_HTML', $path, $ptr, 'markup is not allowed in this field' );
			} elseif ( strlen( $value ) > 2048 ) {
				self::add( $issues, 'E_SCHEMA', $path, $ptr, 'value is longer than 2048 bytes' );
			}
			return;
		}
		if ( is_float( $value ) && ! is_finite( $value ) ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr, 'number must be finite' );
		}
	}

	/* =====================================================================
	 * Other package files
	 * ===================================================================== */

	public static function validate_design_system( $doc, $path ) {
		$issues = array();
		$a      = Marsos_Bridge_Sanitizer::allowlist();
		if ( ! is_array( $doc ) || Marsos_Bridge_Util::is_list( $doc ) ) {
			self::add( $issues, 'E_SCHEMA', $path, '', 'design-system.json must be an object' );
			return $issues;
		}
		$settings = self::kit_settings( $doc );
		foreach ( $settings as $key => $value ) {
			$p = '/kit/' . self::seg( $key );
			if ( in_array( $key, $a['kit']['neverWritten'], true ) ) {
				self::add( $issues, 'E_DISALLOWED_KEY', $path, $p, $key . ' is never written by the bridge' );
			} elseif ( in_array( $key, $a['kit']['itemKeys'], true ) ) {
				self::kit_items( $key, $value, $path, $p, $issues );
			} elseif ( in_array( $key, $a['kit']['scalarKeys'], true ) ) {
				if ( in_array( $key, array( 'site_name', 'site_description' ), true ) ) {
					if ( ! is_string( $value ) || strlen( $value ) > 300 || null !== Marsos_Bridge_Sanitizer::check( $value, 'plain' ) ) {
						self::add( $issues, 'E_UNSAFE_HTML', $path, $p, 'site identity text must be plain text up to 300 bytes' );
					}
				} elseif ( in_array( $key, array( 'body_background_color' ), true ) ) {
					if ( ! is_string( $value ) || ! preg_match( '/^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/', $value ) ) {
						self::add( $issues, 'E_SCHEMA', $path, $p, 'colour must be #RRGGBB or #RRGGBBAA' );
					}
				} else {
					self::scan( $value, $path, $p, $issues, 0 );
				}
			} elseif ( 0 === strpos( (string) $key, 'hello_header_' ) || 0 === strpos( (string) $key, 'hello_footer_' ) ) {
				continue; // Hello header/footer is P1: ignored with a warning during apply.
			} else {
				self::add( $issues, 'E_DISALLOWED_KEY', $path, $p, 'kit key is not in the allow-list' );
			}
		}
		return $issues;
	}

	private static function kit_items( $key, $value, $path, $ptr, &$issues ) {
		$a = Marsos_Bridge_Sanitizer::allowlist();
		if ( ! is_array( $value ) || ! Marsos_Bridge_Util::is_list( $value ) || count( $value ) > 100 ) {
			self::add( $issues, 'E_SCHEMA', $path, $ptr, $key . ' must be a list of up to 100 items' );
			return;
		}
		$is_color = false !== strpos( $key, 'colors' );
		$is_sys   = 0 === strpos( $key, 'system_' );
		foreach ( $value as $i => $item ) {
			$p = $ptr . '/' . $i;
			if ( ! is_array( $item ) || ! isset( $item['_id'] ) || ! is_string( $item['_id'] ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $p, 'kit item needs a string _id' );
				continue;
			}
			$id_ok = $is_sys ? in_array( $item['_id'], $a['globalIds'], true ) : (bool) preg_match( '/^[0-9a-f]{7}$/', $item['_id'] );
			if ( ! $id_ok ) {
				self::add( $issues, 'E_SCHEMA', $path, $p . '/_id', $is_sys ? 'system item _id must be primary, secondary, text or accent' : 'custom item _id must be 7 lower-case hex characters' );
			}
			foreach ( $item as $k => $v ) {
				$ip = $p . '/' . self::seg( $k );
				if ( '_id' === $k ) {
					continue;
				}
				if ( 'title' === $k ) {
					if ( ! is_string( $v ) || strlen( $v ) > 200 || null !== Marsos_Bridge_Sanitizer::check( $v, 'plain' ) ) {
						self::add( $issues, 'E_UNSAFE_HTML', $path, $ip, 'title must be plain text up to 200 bytes' );
					}
				} elseif ( $is_color && 'color' === $k ) {
					if ( ! is_string( $v ) || ! preg_match( '/^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/', $v ) ) {
						self::add( $issues, 'E_SCHEMA', $path, $ip, 'colour must be #RRGGBB or #RRGGBBAA' );
					}
				} elseif ( ! $is_color && preg_match( $a['kit']['typographyField'], (string) $k ) ) {
					self::scan( $v, $path, $ip, $issues, 0 );
				} else {
					self::add( $issues, 'E_DISALLOWED_KEY', $path, $ip, 'kit item key is not allowed' );
				}
			}
		}
	}

	public static function validate_site_settings( $doc, $path ) {
		$issues = array();
		if ( ! is_array( $doc ) || Marsos_Bridge_Util::is_list( $doc ) ) {
			self::add( $issues, 'E_SCHEMA', $path, '', 'site-settings.json must be an object' );
			return $issues;
		}
		foreach ( $doc as $k => $v ) {
			if ( 'frontPage' === $k ) {
				if ( null !== $v && ( ! is_string( $v ) || ! preg_match( '/^[A-Za-z0-9_-]{1,64}$/', $v ) ) ) {
					self::add( $issues, 'E_SCHEMA', $path, '/frontPage', 'frontPage must be a marsosPageId or null' );
				}
			} elseif ( 'unpublishMissing' === $k ) {
				if ( ! is_bool( $v ) ) {
					self::add( $issues, 'E_SCHEMA', $path, '/unpublishMissing', 'unpublishMissing must be a boolean' );
				}
			} else {
				self::add( $issues, 'E_DISALLOWED_KEY', $path, '/' . self::seg( $k ), 'nothing but frontPage and unpublishMissing is accepted' );
			}
		}
		return $issues;
	}

	public static function validate_assets_index( $doc, $path ) {
		$issues = array();
		if ( ! is_array( $doc ) || ! Marsos_Bridge_Util::is_list( $doc ) || count( $doc ) > 500 ) {
			self::add( $issues, 'E_SCHEMA', $path, '', 'assets/index.json must be a list of up to 500 assets' );
			return $issues;
		}
		$seen = array();
		foreach ( $doc as $i => $row ) {
			$p = '/' . $i;
			if ( ! is_array( $row ) || ! isset( $row['assetId'], $row['sha256'], $row['attachmentId'] ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $p, 'asset needs assetId, sha256 and attachmentId' );
				continue;
			}
			if ( ! is_string( $row['assetId'] ) || ! preg_match( '/^[A-Za-z0-9_-]{1,64}$/', $row['assetId'] ) || isset( $seen[ $row['assetId'] ] ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $p . '/assetId', 'assetId must be unique and URL-safe' );
			}
			$seen[ (string) $row['assetId'] ] = true;
			if ( null === Marsos_Bridge_Util::hex( $row['sha256'] ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $p . '/sha256', 'sha256 must be sha256:<64 hex>' );
			}
			if ( ! is_int( $row['attachmentId'] ) || $row['attachmentId'] < 1 ) {
				self::add( $issues, 'E_SCHEMA', $path, $p . '/attachmentId', 'attachmentId must be a positive integer' );
			}
			if ( isset( $row['alt'] ) && ( ! is_string( $row['alt'] ) || strlen( $row['alt'] ) > 1000 || null !== Marsos_Bridge_Sanitizer::check( $row['alt'], 'plain' ) ) ) {
				self::add( $issues, 'E_UNSAFE_HTML', $path, $p . '/alt', 'alt must be plain text' );
			}
			if ( isset( $row['decorative'] ) && ! is_bool( $row['decorative'] ) ) {
				self::add( $issues, 'E_SCHEMA', $path, $p . '/decorative', 'decorative must be a boolean' );
			}
		}
		return $issues;
	}

	public static function validate_dependencies( $doc, $path ) {
		$issues = array();
		if ( ! is_array( $doc ) || Marsos_Bridge_Util::is_list( $doc ) ) {
			self::add( $issues, 'E_SCHEMA', $path, '', 'required-dependencies.json must be an object' );
			return $issues;
		}
		if ( ! Marsos_Bridge_Capabilities::elementor_supported() ) {
			self::add( $issues, 'E_CAP_ELEMENTOR', $path, '/elementor', 'Elementor is missing or older than ' . Marsos_Bridge_Capabilities::ELEMENTOR_FLOOR );
			return $issues;
		}
		if ( isset( $doc['elementor']['min'] ) && is_string( $doc['elementor']['min'] ) && version_compare( (string) Marsos_Bridge_Capabilities::elementor_version(), $doc['elementor']['min'], '<' ) ) {
			self::add( $issues, 'E_CAP_ELEMENTOR', $path, '/elementor/min', 'Elementor ' . $doc['elementor']['min'] . ' or newer is required' );
		}
		$features = isset( $doc['features'] ) && is_array( $doc['features'] ) ? $doc['features'] : array();
		foreach ( $features as $f ) {
			if ( 'container' === $f && ! Marsos_Bridge_Capabilities::feature_active( 'container' ) ) {
				self::add( $issues, 'E_CAP_CONTAINER', $path, '/features', 'the Container feature is not active' );
			}
			if ( 'nested-elements' === $f && ! Marsos_Bridge_Capabilities::feature_active( 'nested-elements' ) ) {
				self::add( $issues, 'E_CAP_NESTED', $path, '/features', 'the Nested Elements feature is not active' );
			}
		}
		if ( ! empty( $doc['pro'] ) && ! defined( 'ELEMENTOR_PRO_VERSION' ) ) {
			self::add( $issues, 'E_CAP_PRO', $path, '/pro', 'Elementor Pro is required but not active' );
		}
		if ( isset( $doc['theme'] ) && is_string( $doc['theme'] ) && get_stylesheet() !== $doc['theme'] && get_template() !== $doc['theme'] ) {
			// Not an error: reported as a warning by the caller.
			return $issues;
		}
		return $issues;
	}
}
