#!/usr/bin/env bash
# Builds and signs the app without Android Studio: ./build.sh
# Needs Java 17 or newer, curl, and three small Android tools (Debian, Ubuntu: apt install aapt apksigner zipalign).
# The result is build/solo-levelling.apk.
set -euo pipefail
cd "$(dirname "$0")"
OUT=build; LIBS=${LIBS:-$OUT/libs}
MIN_SDK=26; TARGET_SDK=35

# Android's own classes to compile against (Android 13, from Maven Central), and Google's converter to Android's format.
fetch() { # name, address, sha256
  if [ ! -f "$LIBS/$1" ]; then mkdir -p "$LIBS"; echo "Downloading $1"; curl -fsSL --retry 5 --retry-delay 4 -o "$LIBS/$1.part" "$2"; mv "$LIBS/$1.part" "$LIBS/$1"; fi
  echo "$3  $LIBS/$1" | sha256sum -c --quiet
}
fetch android-all-13.jar https://repo1.maven.org/maven2/org/robolectric/android-all/13-robolectric-9030017/android-all-13-robolectric-9030017.jar 6e67dca81d30295e31ee6a28cfb601b6b66aaeaee51a92386ed099a64cea5996
fetch r8lib.jar https://storage.googleapis.com/r8-releases/raw/8.7.18/r8lib.jar 58366f77067207c39a17d469de7b05701d2877212a9c55201bcb0af43e59e903
ANDROID=$LIBS/android-all-13.jar

rm -rf $OUT/work && mkdir -p $OUT/work/{classes,dex,tests}

# The parts that need no phone are tested right here.
javac -encoding UTF-8 -nowarn -d $OUT/work/tests android/java/app/sololevelling/runner/{Http,Store,Pages}.java test/java/app/sololevelling/runner/ShellTest.java
java -Djava.net.useSystemProxies=false -cp $OUT/work/tests app.sololevelling.runner.ShellTest web

aapt2 compile --dir android/res -o $OUT/work/res.zip
aapt2 link -I "$ANDROID" --manifest android/AndroidManifest.xml -A web --min-sdk-version $MIN_SDK --target-sdk-version $TARGET_SDK \
  -o $OUT/work/app.apk $OUT/work/res.zip
# Java 8's own classes with Android's beside them: nothing newer than the oldest phone knows gets in.
javac -encoding UTF-8 -nowarn --release 8 -Xlint:-options -cp "$ANDROID" -d $OUT/work/classes $(find android/java -name '*.java')
JDK=$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")
java -cp "$LIBS/r8lib.jar" com.android.tools.r8.D8 --release --min-api $MIN_SDK --lib "$JDK" --lib "$ANDROID" --output $OUT/work/dex $(find $OUT/work/classes -name '*.class')
(cd $OUT/work/dex && zip -q -X ../app.apk classes.dex)
zipalign -p -f 4 $OUT/work/app.apk $OUT/work/aligned.apk

# An update only installs over the app when it carries the same signature, so the key is made once and kept.
# It never goes into the repository.
KEY=${SIGNING_KEY:-signing/solo-levelling.p12}
if [ ! -f "$KEY" ]; then
  mkdir -p "$(dirname "$KEY")"
  (umask 077; head -c 24 /dev/urandom | base64 | tr -d '/+=\n' > "$KEY.password")
  keytool -genkeypair -keystore "$KEY" -storetype PKCS12 -storepass:file "$KEY.password" -alias app -keyalg RSA -keysize 3072 -validity 18250 -dname "CN=Solo Levelling"
  chmod 600 "$KEY"
fi
apksigner sign --ks "$KEY" --ks-pass "file:$KEY.password" --ks-key-alias app --min-sdk-version $MIN_SDK --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true \
  --out $OUT/solo-levelling.apk $OUT/work/aligned.apk
apksigner verify --min-sdk-version $MIN_SDK $OUT/solo-levelling.apk
rm -f $OUT/solo-levelling.apk.idsig
ls -l $OUT/solo-levelling.apk
