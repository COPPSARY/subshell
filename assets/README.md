# SubShell icons

`subshell/icon.svg` is the supplied SubShell artwork and the source for application icons.
Keep its proportions when exporting. Development icons retain a blue background and nightly
icons a dark purple background so installed channels remain distinguishable.

Run `vp run icons:export` to generate the desktop, iOS PNG, Windows ICO, web icons, and the
mark layers used by the existing iOS Icon Composer projects. This uses the existing Sharp
dependency and works on Windows, macOS, and Linux. Run `vp run icons:check` to verify exports.
Run `vp run icons:export:android` afterwards to regenerate Android adaptive and notification icons.

The existing asset filenames remain stable for packaging and native project references.
The Icon Composer projects retain their platform background and appearance settings.
