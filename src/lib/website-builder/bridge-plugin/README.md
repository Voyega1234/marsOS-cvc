# MarsOS Website Bridge (WordPress plugin)

Source: `marsos-website-bridge/` (PHP 7.4+, needs Elementor 3.25+). No zip is committed.

## Build the zip

```
cd src/lib/website-builder/bridge-plugin
zip -r /tmp/marsos-website-bridge.zip marsos-website-bridge
```

Upload it in wp-admin > Plugins > Add New > Upload, or copy the folder to
`wp-content/plugins/marsos-website-bridge/`.

## Test on a local WordPress

1. Copy the folder into `wp-content/plugins/` of a local site (WP_ENVIRONMENT_TYPE=local lets
   Application Passwords work over HTTP on loopback).
2. Activate: `POST /wp-json/wp/v2/plugins/marsos-website-bridge/marsos-website-bridge` with
   `{"status":"active"}`.
3. Create an Application Password for an administrator and export `WP_URL`, `WP_USER`, `WP_APP_PASSWORD`.
4. Run the end-to-end script: `node run.mjs` (fetch only, no dependencies).

## API

See `src/lib/website-builder/docs/BRIDGE_API.md`. Routes (0.2.0): `GET /status` (with per-page drift),
`GET /capabilities`, `POST /validate-package`, `POST /import` (begin, part, commit, step, cancel),
`GET /import/{id}`, `POST /rollback` (manual rollback of a finished import), `POST /disconnect`
(removes the plugin's data and deactivates it; pages, Elementor data, kit and Yoast values stay; the
plugin files are not deleted).
Yoast fields are written by the seo unit. Not in this version: menus, Hello header/footer, Pro templates.
