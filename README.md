<img src="extension/logo.svg" alt="" width="64" height="64">

# X Linguo

A Firefox extension that translates posts on X and explains English expressions inline. Choose a translation language in Settings. Russian is the default.

## Installation

1. In Firefox 140 or later, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select [`extension/manifest.json`](extension/manifest.json).
2. Click the X Linguo toolbar icon to open Settings. Enter your API key, choose your translation language and English proficiency, then click **Save**. [Get an OpenRouter API key](https://openrouter.ai/keys).
3. Click **Translate post** below a post to translate its text, or **Language hints** below an English-language post for explanations of individual expressions.

A temporary installation lasts until Firefox restarts. A permanent installation in standard Firefox requires an XPI signed by Mozilla. [Mozilla’s signing guide](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/).

When you request a translation or hint, X Linguo sends the post text and translation language to OpenRouter. Hint requests also include your English proficiency and expressions already explained in that post. X Linguo uses your API key to authenticate requests and stores the key and your settings in your Firefox profile.

## Development

`npm run test:background` runs the background tests on Node.js 20 or later. On Node.js 26, `npm ci && npm test` also runs the interface tests with `jsdom`.

Run the following command from the project root on Node.js 22 or later to build the unsigned `dist/x-linguo.xpi` package.

```sh
npx --yes web-ext@10 build --source-dir extension --artifacts-dir dist --filename x-linguo.xpi --overwrite-dest
```
