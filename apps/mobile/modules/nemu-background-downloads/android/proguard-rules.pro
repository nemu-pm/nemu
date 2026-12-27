# WorkManager creates every request's input merger (OverwritingInputMerger by
# default) reflectively. Its consumer rule keeps the class only, which under
# R8 full mode drops the no-arg constructor: the worker then never starts
# ("Could not create Input Merger").
-keep class * extends androidx.work.InputMerger {
    public <init>();
}
