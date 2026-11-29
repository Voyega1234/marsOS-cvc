=== MarsOS Website Bridge ===
Contributors: marsos
Requires at least: 6.8
Tested up to: 6.8
Requires PHP: 7.4
Stable tag: 0.2.0
License: GPLv2 or later

Receives a validated website package from MarsOS and applies it to Elementor pages, with verification and automatic rollback.

== Description ==

The bridge exposes a small authenticated REST API under /wp-json/marsos-bridge/v1/. It accepts only JSON data, never code. Access needs an administrator Application Password. It makes no front-end changes and registers no cron events or custom tables.

Deleting the plugin removes its own data only. Pages, the Elementor kit and media stay on the site.

== Changelog ==

= 0.2.0 =
* POST /rollback: roll back a finished import on request (refused when a newer import is applied on top).
* POST /disconnect: remove everything the plugin stored, keep the site, deactivate the plugin.
* GET /status reports per page whether it is unchanged, changed in WordPress since the last import, or deleted.

= 0.1.0 =
* First P0 release: status, capabilities, validate-package, import with snapshot, verify and rollback.
