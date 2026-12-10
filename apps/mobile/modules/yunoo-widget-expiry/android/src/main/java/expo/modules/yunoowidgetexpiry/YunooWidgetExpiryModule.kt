package expo.modules.yunoowidgetexpiry

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class YunooWidgetExpiryModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("YunooWidgetExpiry")
    Function("schedule") { name: String, deadlines: List<Double> ->
      val context = appContext.reactContext ?: return@Function
      WidgetExpiryReceiver.schedule(context, name, deadlines.map { it.toLong() }.toLongArray())
    }
    Function("hasInstalledWidget") { name: String ->
      val context = appContext.reactContext ?: appContext.currentActivity ?: return@Function true
      WidgetExpiryReceiver.hasInstalledWidget(context, name)
    }
  }
}
