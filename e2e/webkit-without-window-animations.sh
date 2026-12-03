#!/usr/bin/env bash
# Starts Playwright's WebKit with the window animations off, on a Mac only (playwright.config.ts).
# Playwright refuses a launch argument that does not start with a dash, so the NO of this Cocoa
# setting cannot go in launchOptions.args and is added here. The config names the browser to start
# in SETLIST_E2E_WEBKIT.
exec "$SETLIST_E2E_WEBKIT" "$@" -NSAutomaticWindowAnimationsEnabled NO
