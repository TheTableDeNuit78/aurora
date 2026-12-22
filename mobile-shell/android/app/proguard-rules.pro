# R8 takes out what nothing calls. Android's own entry points (the manifest, the layouts) and
# androidx.webkit bring their rules with them; nothing else here is reached by its name.
# The names stay, so that the diagnostics of a crash can be read as they are.
-dontobfuscate
-keepattributes SourceFile,LineNumberTable
