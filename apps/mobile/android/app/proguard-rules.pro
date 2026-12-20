# R8 rules for release builds. The Flutter Gradle plugin already ships the
# engine keep rules; add app/plugin specific rules here if a release build
# reports missing classes.

# Flutter embeds optional Play Core deferred-component classes it never uses.
-dontwarn com.google.android.play.core.**

# Keep annotations / generic signatures used by reflection-based plugins.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
