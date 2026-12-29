#!/bin/bash
# The only file to open on a Mac. The first run downloads what is missing and puts a shortcut on the Desktop.
cd "$(dirname "$0")" || exit 1
home="$HOME/Library/Application Support/ecloud"
version=v24.24.0

node_ok() {
  node -e "const [a, b] = process.versions.node.split('.').map(Number); process.exit(a > 24 || (a === 24 && b >= 3) ? 0 : 1)" >/dev/null 2>&1
}

if ! node_ok; then
  if [ "$(uname -m)" = arm64 ]; then
    name=node-$version-darwin-arm64 sum=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
  else
    name=node-$version-darwin-x64 sum=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
  fi
  export PATH="$home/$name/bin:$PATH"
fi
if ! node_ok; then
  # Before Node.js is there, the language cannot be chosen yet, so these lines come in both.
  echo "ecloud needs Node.js 24.3 or newer (free, https://nodejs.org)."
  echo "ecloud cần Node.js 24.3 trở lên (miễn phí)."
  read -r -p "Download it for ecloud only / Tải về dùng riêng cho ecloud (y/n): " answer
  case "$answer" in y | Y) ;; *) exit 1 ;; esac
  mkdir -p "$home"
  file="$home/node.tar.gz"
  curl -f -# -o "$file" "https://nodejs.org/dist/$version/$name.tar.gz" &&
    echo "$sum  $file" | shasum -a 256 -c - >/dev/null &&
    tar -xzf "$file" -C "$home"
  rm -f "$file"
  if ! node_ok; then
    echo "Could not download Node.js. Install it from https://nodejs.org, then open this file again."
    echo "Tải Node.js không thành công. Hãy cài từ https://nodejs.org rồi mở lại file này."
    exit 1
  fi
fi

if [ ! -d node_modules/@mtcute/node ]; then
  echo "Downloading libraries, first run only / Đang tải thư viện, chỉ lần đầu mới cần..."
  if ! npm ci --omit=dev --no-fund --no-audit --no-update-notifier --loglevel=error; then
    echo "Could not download the libraries. Check your connection, then open this file again."
    echo "Tải thư viện không thành công. Hãy kiểm tra mạng rồi mở lại file này."
    exit 1
  fi
  printf '#!/bin/bash\nexec bash %q\n' "$PWD/ecloud.command" > "$HOME/Desktop/eCloud.command" && chmod +x "$HOME/Desktop/eCloud.command"
fi

exec node src/main.ts
