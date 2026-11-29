<?php
/**
 * Allow-lists shipped as code. The package cannot extend them.
 *
 * In the product this file is generated from the app's TypeScript catalogue
 * (COMPONENT_SCHEMA section 3.1). This hand-written copy covers the MVP catalogue.
 *
 * Text classes: plain | inline | rich (COMPONENT_SCHEMA section 5).
 * "typo" lists typography group prefixes, e.g. "title_typography" allows
 * title_typography_typography, title_typography_font_size, ... (+ _tablet / _mobile).
 * Every settings key also accepts a "_tablet" or "_mobile" suffix.
 *
 * @package MarsosBridge
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

$common_widget_keys = array(
	'_margin',
	'_padding',
	'_element_width',
	'_element_custom_width',
	'_element_id',
	'_css_classes',
	'_z_index',
	'hide_desktop',
	'hide_tablet',
	'hide_mobile',
);

return array(
	'elTypes'         => array( 'container', 'widget' ),
	'rejectedWidgets' => array( 'html' ),
	'forbiddenKeys'   => array( '__dynamic__', 'custom_css', '_attributes' ),
	'globalIds'       => array( 'primary', 'secondary', 'text', 'accent' ),
	'shortcodeRegex'  => '/^\[(contact-form-7|wpforms|fluentform) id="[1-9][0-9]{0,8}"\]$/',
	'shortcodePlugin' => array(
		'contact-form-7' => 'contact-form-7/wp-contact-form-7.php',
		'wpforms'        => 'wpforms-lite/wpforms.php',
		'fluentform'     => 'fluentform/fluentform.php',
	),
	'templates'       => array( 'default', 'elementor_header_footer', 'elementor_canvas' ),
	'pageSettings'    => array( 'hide_title', 'background_background', 'background_color', '__globals__' ),

	'container'       => array(
		'keys' => array(
			'html_tag',
			'content_width',
			'boxed_width',
			'width',
			'min_height',
			'flex_direction',
			'flex_justify_content',
			'flex_align_items',
			'flex_gap',
			'flex_wrap',
			'padding',
			'margin',
			'background_background',
			'background_color',
			'background_image',
			'background_size',
			'background_position',
			'border_border',
			'border_width',
			'border_color',
			'border_radius',
			'box_shadow_box_shadow_type',
			'box_shadow_box_shadow',
			'overflow',
			'_element_id',
			'css_classes',
			'_css_classes',
			'z_index',
			'_z_index',
			'hide_desktop',
			'hide_tablet',
			'hide_mobile',
		),
		'typo' => array(),
		'text' => array(),
		'enum' => array(
			'html_tag'      => array( 'div', 'section', 'header', 'footer', 'main', 'article', 'aside', 'nav' ),
			'content_width' => array( 'boxed', 'full' ),
		),
	),

	'widgets'         => array(
		'heading'              => array(
			'keys' => array_merge( $common_widget_keys, array( 'title', 'header_size', 'link', 'align', 'title_color' ) ),
			'typo' => array( 'typography' ),
			'text' => array( 'title' => 'inline' ),
			'enum' => array( 'header_size' => array( 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'span' ) ),
		),
		'text-editor'          => array(
			'keys' => array_merge( $common_widget_keys, array( 'editor', 'align', 'text_color', 'link_color' ) ),
			'typo' => array( 'typography' ),
			'text' => array( 'editor' => 'rich' ),
			'enum' => array(),
		),
		'image'                => array(
			'keys' => array_merge( $common_widget_keys, array( 'image', 'image_size', 'link_to', 'link', 'caption_source', 'caption', 'align', 'width', 'space', 'height', 'object-fit', 'image_border_radius' ) ),
			'typo' => array(),
			'text' => array( 'caption' => 'plain' ),
			'enum' => array(),
		),
		'button'               => array(
			'keys' => array_merge( $common_widget_keys, array( 'text', 'link', 'selected_icon', 'icon_align', 'align', 'size', 'button_text_color', 'background_background', 'background_color', 'hover_color', 'button_background_hover_background', 'button_background_hover_color', 'border_border', 'border_width', 'border_color', 'border_radius', 'text_padding' ) ),
			'typo' => array( 'typography' ),
			'text' => array( 'text' => 'plain' ),
			'enum' => array( 'size' => array( 'xs', 'sm', 'md', 'lg', 'xl' ) ),
		),
		'icon'                 => array(
			'keys' => array_merge( $common_widget_keys, array( 'selected_icon', 'link', 'align', 'primary_color', 'size', 'view', 'shape' ) ),
			'typo' => array(),
			'text' => array(),
			'enum' => array(),
		),
		'icon-box'             => array(
			'keys' => array_merge( $common_widget_keys, array( 'selected_icon', 'title_text', 'description_text', 'link', 'title_size', 'position', 'text_align', 'primary_color', 'icon_size', 'icon_space', 'title_color', 'title_bottom_space', 'description_color' ) ),
			'typo' => array( 'title_typography', 'description_typography' ),
			'text' => array( 'title_text' => 'inline', 'description_text' => 'inline' ),
			'enum' => array(),
		),
		'image-box'            => array(
			'keys' => array_merge( $common_widget_keys, array( 'image', 'title_text', 'description_text', 'link', 'title_size', 'position', 'text_align', 'image_size', 'image_border_radius', 'title_color', 'description_color' ) ),
			'typo' => array( 'title_typography', 'description_typography' ),
			'text' => array( 'title_text' => 'inline', 'description_text' => 'inline' ),
			'enum' => array(),
		),
		'icon-list'            => array(
			'keys'     => array_merge( $common_widget_keys, array( 'icon_list', 'view', 'icon_color', 'text_color', 'icon_size', 'space_between' ) ),
			'typo'     => array( 'icon_typography' ),
			'text'     => array(),
			'enum'     => array(),
			'repeater' => array( 'icon_list' => array( '_id', 'text', 'selected_icon', 'link' ) ),
			'rtext'    => array( 'text' => 'plain' ),
		),
		'divider'              => array(
			'keys' => array_merge( $common_widget_keys, array( 'style', 'weight', 'width', 'color', 'align', 'gap' ) ),
			'typo' => array(),
			'text' => array(),
			'enum' => array( 'style' => array( 'solid', 'dashed', 'dotted', 'double' ) ),
		),
		'spacer'               => array(
			'keys' => array_merge( $common_widget_keys, array( 'space' ) ),
			'typo' => array(),
			'text' => array(),
			'enum' => array(),
		),
		'nested-accordion'     => array(
			'keys'     => array_merge( $common_widget_keys, array( 'items', 'faq_schema', 'default_state', 'title_tag', 'max_items_expended', 'normal_title_color', 'active_title_color', 'content_padding' ) ),
			'typo'     => array( 'title_typography' ),
			'text'     => array(),
			'enum'     => array(),
			'repeater' => array( 'items' => array( '_id', 'item_title', 'element_css_id' ) ),
			'rtext'    => array( 'item_title' => 'inline' ),
			'nested'   => true,
		),
		'testimonial'          => array(
			'keys' => array_merge( $common_widget_keys, array( 'testimonial_content', 'testimonial_image', 'testimonial_name', 'testimonial_job', 'link', 'testimonial_alignment', 'testimonial_image_position', 'content_content_color', 'name_text_color', 'job_text_color' ) ),
			'typo' => array(),
			'text' => array( 'testimonial_content' => 'inline', 'testimonial_name' => 'inline', 'testimonial_job' => 'inline' ),
			'enum' => array(),
		),
		'counter'              => array(
			'keys' => array_merge( $common_widget_keys, array( 'starting_number', 'ending_number', 'prefix', 'suffix', 'title', 'thousand_separator', 'number_color', 'title_color' ) ),
			'typo' => array( 'typography_number' ),
			'text' => array( 'prefix' => 'plain', 'suffix' => 'plain', 'title' => 'plain' ),
			'enum' => array(),
		),
		'video'                => array(
			'keys' => array_merge( $common_widget_keys, array( 'video_type', 'youtube_url', 'vimeo_url', 'hosted_url', 'show_image_overlay', 'image_overlay', 'yt_privacy', 'lazy_load', 'aspect_ratio' ) ),
			'typo' => array(),
			'text' => array(),
			'enum' => array( 'video_type' => array( 'youtube', 'vimeo', 'hosted' ) ),
		),
		'google_maps'          => array(
			'keys' => array_merge( $common_widget_keys, array( 'address', 'zoom', 'height' ) ),
			'typo' => array(),
			'text' => array( 'address' => 'plain' ),
			'enum' => array(),
		),
		'social-icons'         => array(
			'keys'     => array_merge( $common_widget_keys, array( 'social_icon_list', 'shape', 'align', 'icon_color', 'icon_primary_color', 'icon_secondary_color', 'icon_size', 'icon_spacing' ) ),
			'typo'     => array(),
			'text'     => array(),
			'enum'     => array(),
			'repeater' => array( 'social_icon_list' => array( '_id', 'social_icon', 'link' ) ),
			'rtext'    => array(),
		),
		'shortcode'            => array(
			'keys' => array_merge( $common_widget_keys, array( 'shortcode' ) ),
			'typo' => array(),
			'text' => array(),
			'enum' => array(),
		),
		'wp-widget-nav_menu'   => array(
			'keys' => array_merge( $common_widget_keys, array( 'wp' ) ),
			'typo' => array(),
			'text' => array(),
			'enum' => array(),
		),
	),

	'kit'             => array(
		'scalarKeys'      => array( 'container_width', 'space_between_widgets', 'body_background_background', 'body_background_color', 'default_generic_fonts', 'site_name', 'site_description', 'site_logo', 'site_favicon' ),
		'itemKeys'        => array( 'system_colors', 'custom_colors', 'system_typography', 'custom_typography' ),
		'typographyField' => '/^typography_(typography|font_family|font_weight|font_size|line_height|letter_spacing|text_transform|font_style|text_decoration|word_spacing)(_tablet|_mobile)?$/',
		'neverWritten'    => array( 'active_breakpoints', 'custom_css', 'viewport_md', 'viewport_lg' ),
		'optionKeys'      => array( 'show_on_front', 'page_on_front', 'blogname', 'blogdescription', 'site_icon' ),
	),

	'ksesInline'      => array(
		'strong' => array(),
		'em'     => array(),
		'b'      => array(),
		'i'      => array(),
		'br'     => array(),
		'span'   => array(),
		'a'      => array(
			'href'   => true,
			'target' => true,
			'rel'    => true,
		),
	),
	'ksesRichExtra'   => array(
		'p'          => array(),
		'ul'         => array(),
		'ol'         => array(),
		'li'         => array(),
		'blockquote' => array(),
		'sub'        => array(),
		'sup'        => array(),
		's'          => array(),
		'u'          => array(),
		'h3'         => array(),
		'h4'         => array(),
	),
	'protocols'       => array( 'http', 'https', 'mailto', 'tel' ),
);
