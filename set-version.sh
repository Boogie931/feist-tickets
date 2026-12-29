#!/bin/sh
# Run before each release: sh set-version.sh
# Stamps every file reference, so browsers never mix old and new cached files.
v=$(date +%Y%m%d%H%M%S)
sed -i -E "s#((\./|\"|')(vendor/)?(app|logic|report|store-demo|store-firebase|config|firebase|pdf|styles)\.(js|css))(\?v=[0-9]+)?(['\"])#\1?v=$v\7#g" index.html app.js report.js store-firebase.js
