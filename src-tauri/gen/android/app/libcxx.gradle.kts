// Copies libc++_shared.so from the NDK into jniLibs for every ABI being built.
// Needed because the Cactus engine (cactus-sys) links the shared C++ runtime on Android.
// (The tauri CLI also copies it; this is a safety net that does not depend on that.)
// Applied from app/build.gradle.kts (`apply(from = file("libcxx.gradle.kts"))`). See docs/NATIVE.md.
// Everything is resolved at configuration time into plain values so the task is configuration-cache safe.

run {
    val tripleByAbi = mapOf(
        "arm64-v8a" to "aarch64-linux-android",
        "armeabi-v7a" to "arm-linux-androideabi",
        "x86" to "i686-linux-android",
        "x86_64" to "x86_64-linux-android",
    )
    val abis: List<String> = (findProperty("abiList") as? String)?.split(',') ?: tripleByAbi.keys.toList()

    var ndk: File? = listOf("NDK_HOME", "ANDROID_NDK_HOME", "ANDROID_NDK_ROOT")
        .mapNotNull { System.getenv(it) }
        .firstOrNull { it.isNotBlank() && File(it).isDirectory }
        ?.let { File(it) }
    if (ndk == null) {
        val sdk = listOf("ANDROID_HOME", "ANDROID_SDK_ROOT").mapNotNull { System.getenv(it) }.firstOrNull { it.isNotBlank() }
        if (sdk != null) {
            ndk = File(sdk, "ndk").listFiles()?.filter { it.isDirectory }?.maxByOrNull { it.name }
        }
    }
    val sysrootLib: File? = ndk?.let { File(it, "toolchains/llvm/prebuilt").listFiles()?.firstOrNull { d -> d.isDirectory } }
        ?.let { File(it, "sysroot/usr/lib") }
    val jniLibsDir: File = file("src/main/jniLibs")
    val pairs: List<Pair<String, String>> = abis.mapNotNull { abi -> tripleByAbi[abi]?.let { abi to it } }

    val copyLibcxxShared = tasks.register("copyLibcxxShared") {
        group = "rust"
        description = "Copy libc++_shared.so from the NDK into src/main/jniLibs/<abi>"
        doLast {
            val lib = sysrootLib ?: throw GradleException("NDK not found: set NDK_HOME (or ANDROID_NDK_HOME / ANDROID_HOME)")
            for ((abi, triple) in pairs) {
                val src = File(lib, "$triple/libc++_shared.so")
                if (!src.isFile) throw GradleException("libc++_shared.so not found at $src")
                val dest = File(jniLibsDir, "$abi/libc++_shared.so")
                dest.parentFile.mkdirs()
                src.copyTo(dest, overwrite = true)
            }
        }
    }

    tasks.configureEach {
        if (name.startsWith("merge") && name.endsWith("JniLibFolders")) {
            dependsOn(copyLibcxxShared)
        }
    }
}
