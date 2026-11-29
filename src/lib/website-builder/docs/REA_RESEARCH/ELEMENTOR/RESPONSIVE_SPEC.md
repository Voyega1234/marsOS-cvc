# Elementor Responsive Spec (question D)

Version: Elementor Free **4.4.2**. Paths are relative to the plugin root.

## Observed behavior

- Responsive values are stored as **sibling keys with a device suffix**: `padding`, `padding_tablet`, `padding_mobile`.
  - The desktop value is the unsuffixed key.
  - A missing suffixed key inherits from the next larger device.
- Only mobile and tablet are active on a default site. The extra devices (mobile extra, tablet extra, laptop, widescreen) exist but are off unless the kit enables them.
- Hiding an element per device is a separate SWITCHER per device that adds a CSS class.

## Verified technical facts (with citations)

**Breakpoint keys and the `viewport_` prefix:** `core/breakpoints/manager.php:16-23`. The keys are:
- `mobile`
- `mobile_extra`
- `tablet`
- `tablet_extra`
- `laptop`
- `desktop`
- `widescreen`

**Default values** (`core/breakpoints/manager.php:313-341`):

| Device key | Direction | Default px |
|---|---|---|
| mobile | max | 767 |
| mobile_extra | max | 880 |
| tablet | max | 1024 |
| tablet_extra | max | 1200 |
| laptop | max | 1366 |
| widescreen | min | 2400 |
| desktop | (base, no suffix) | – |

**Active breakpoints**
- Only `mobile` and `tablet` are active by default. Others need to be listed in the kit setting `active_breakpoints` as `viewport_<key>` (`core/breakpoints/manager.php:435-470`; kit control `core/kits/documents/tabs/settings-layout.php:17,213`).
- Custom breakpoint values are stored in the kit as `viewport_mobile`, `viewport_tablet` and so on.
- The `additional_custom_breakpoints` experiment is default active (`core/experiments/manager.php:395-404`).

**Suffix rule**
- The key is `<control>_<device>` for each non-desktop device. Desktop has no suffix (`includes/base/controls-stack.php:979-980`).
- Docs: "responsive controls are saved with a device suffix … only devices that were set are stored" (https://developers.elementor.com/docs/data-structure/responsive-data).

**Editor vs CSS registration**
- With responsive control duplication mode `off` (the default, `core/breakpoints/manager.php:67`), PHP registers only the base control for the editor (`includes/base/controls-stack.php:896-922`). The editor reads the suffixed values itself.
- CSS generation forces duplication mode `on`, so `_tablet` / `_mobile` keys **do** produce media-query CSS (`core/files/css/base.php:190-192,723-747`).

**Hide per device**
- Controls `hide_desktop`, `hide_tablet`, `hide_mobile` (plus `hide_<extra device>` when active). Each is a SWITCHER whose `return_value` is **`hidden-<device>`**, with `prefix_class` `elementor-` (`includes/base/element-base.php:1479-1504`).
- The stored value is therefore `"hide_mobile": "hidden-mobile"`, producing class `elementor-hidden-mobile`.
- Added to containers (`includes/elements/container.php:1906`) and to every widget (`includes/widgets/common-base.php:1348`).

**Row container wraps on mobile.** `flex_direction: row` also emits `--flex-wrap-mobile: wrap` (`includes/controls/groups/flex-container.php:53`). Explicitly set `flex_wrap_mobile: "nowrap"` to keep a mobile row.

**Which controls are responsive.** Most layout and spacing controls are responsive (marked **R** in WIDGET_MAPPING.md):
- container `width`, `min_height`, `boxed_width`, `margin`, `padding`, `border_radius`, every `flex_*` field and every `grid_*` field
- widget `_margin`, `_padding`, `_element_width`, `_element_custom_width`, `align`
- typography `font_size`, `line_height`, `letter_spacing`, `word_spacing`

Non-responsive controls ignore suffixed keys, which are never read. Examples: colours, `header_size`, `text`, `link`.

## Proposed internal implementation

- The internal model holds `value: { base, tablet?, mobile? }` for responsive properties only.
- The compiler emits `key` for `base`, then `key_tablet` and `key_mobile` only when they differ from the inherited value, to keep the JSON lean like the editor does.
- Map our breakpoints to Elementor's defaults: tablet ≤1024, mobile ≤767. If our design system uses other widths, either:
  - accept Elementor's (recommended), or
  - write `viewport_tablet` / `viewport_mobile` into the kit. That is site-wide, so ask the owner first.
- Never emit `_laptop`, `_widescreen` or `_*_extra` keys unless the target site's kit lists them in `active_breakpoints`. Otherwise they are dead data that customers cannot see in the editor.
- Visibility: `hidden: {desktop?, tablet?, mobile?}` compiles to `hide_<device>: "hidden-<device>"`.
- Row layouts: always emit an explicit `flex_direction_mobile` (`column` or `row`). When the row must stay a row on mobile, also emit `flex_wrap_mobile: "nowrap"`.

## Assumptions

- An unset suffixed key inherits from the next larger active device (desktop, then tablet, then mobile). This follows the docs statement and CSS cascade order; it was not runtime-tested for the extra devices.
- The editor shows suffixed values for active devices even though PHP registers only the base control in mode `off`. That is how the editor works; it was not runtime-tested.

## Known limitations

- Changing kit breakpoints regenerates all CSS site-wide and affects every page.
- Container queries and `clamp()` values are not supported as first-class concepts. A SLIDER with unit `custom` can hold `clamp(...)` in newer versions, but this was not verified here.

## MVP priority

1. **P0:** base, tablet and mobile suffixes for container width/padding/margin/flex direction/gap; heading `typography_font_size`; `align`; `hide_*`.
2. **P1:** `flex_wrap_mobile`, `_element_width` per device, line height per device.
3. **P2:** extra breakpoints (read the kit, then allow).

## Functional acceptance tests

| # | Input | Output must contain | Frontend check |
|---|---|---|---|
| R-1 | Padding 80 desktop, 40 mobile | `padding` and `padding_mobile`; no `padding_tablet` | At 800 px wide padding is 80, at 375 px it is 40 |
| R-2 | Two-column row, stack on mobile | `flex_direction:"row"`, `flex_direction_mobile:"column"` | Columns stack at ≤767 px |
| R-3 | Row that must stay a row on mobile | plus `flex_wrap_mobile:"nowrap"` | No wrap at 375 px |
| R-4 | Hide on mobile | `hide_mobile:"hidden-mobile"` | Element `display:none` at ≤767 px, visible at 1024 px |
| R-5 | Laptop value given, site has default kit | Compiler warns and drops `_laptop` | – |
| R-6 | Editor round trip | Open the page in the editor, switch to mobile view | Mobile padding shows 40 |
