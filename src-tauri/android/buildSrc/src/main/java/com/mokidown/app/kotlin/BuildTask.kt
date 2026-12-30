import java.io.File
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.logging.LogLevel
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.TaskAction

open class BuildTask : DefaultTask() {
    @Input
    var rootDirRel: String? = null
    @Input
    var target: String? = null
    @Input
    var release: Boolean? = null

    /** 为当前 Android 构建任务调用原生构建工具。 */
    @TaskAction
    fun assemble() {
        val tauriRoot = rootDirRel ?: throw GradleException("Missing Tauri root")
        val architecture = target ?: throw GradleException("Missing Rust target")
        val root = File(project.projectDir, tauriRoot).canonicalFile.parentFile
        project.exec {
            workingDir(root)
            executable(System.getenv("MOKI_ANDROID_NODE") ?: "node")
            args("scripts/tauri.mjs", "android", "android-studio-script", "--target", architecture)
            if (project.logger.isEnabled(LogLevel.DEBUG)) args("-vv")
            else if (project.logger.isEnabled(LogLevel.INFO)) args("-v")
            if (release == true) args("--release")
        }.assertNormalExitValue()
    }
}
