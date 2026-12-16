/**
 * Tap to Pay on Android runs in a second process of this same app, and Android starts the
 * Application class there too. Stripe asks for two things in `onCreate`: leave at once in that
 * process, and hand the Application to the SDK in the normal one. The SDK's own config plugin
 * (beta.26) does neither, so `expo prebuild` needs this one.
 */
const { withMainApplication } = require('expo/config-plugins')

const MARK = 'TapToPay.isInTapToPayProcess()'
const ANCHOR = /(override fun onCreate\(\) \{\s*\n\s*super\.onCreate\(\)\s*\n)/

function addTapToPay(source) {
  if (source.includes(MARK)) return source
  if (!ANCHOR.test(source)) throw new Error('withTapToPayProcess: MainApplication.onCreate not found')
  return source
    .replace(
      ANCHOR,
      `$1    if (${MARK}) return\n    TerminalApplicationDelegate.onCreate(this)\n`,
    )
    .replace(
      /(import android\.app\.Application\n)/,
      '$1import com.stripeterminalreactnative.TapToPay\nimport com.stripeterminalreactnative.TerminalApplicationDelegate\n',
    )
}

module.exports = (config) =>
  withMainApplication(config, (mod) => {
    mod.modResults.contents = addTapToPay(mod.modResults.contents)
    return mod
  })
module.exports.addTapToPay = addTapToPay
