# sunpath-ar（日照AR）

スマホのカメラ越しに、その場所の太陽の通り道（季節ごと）と山の稜線を重ねて表示し、
「何時に日が差し、何時に山に隠れるか」を確認する Web アプリです。

- 公開URL: https://kazuwow.github.io/sunpath-ar/
- 位置情報はサーバーに送らず、すべて端末内で計算します
- 標高: 国土地理院 標高タイルを加工して作成（[地理院タイル一覧](https://maps.gsi.go.jp/development/ichiran.html)）

## 開発

```sh
npm install
npm run dev     # 開発サーバー
npm test        # 単体テスト
npm run build   # 本番ビルド（dist/）
```

`main` に push すると GitHub Actions がテスト → ビルド → GitHub Pages 公開を行います。

## 構成

- `src/core/` 計算（DOM なし、`tests/core/` で単体テスト）
- `src/data/` 標高タイルの取得・キャッシュ
- `src/sensors/` 位置・向き・カメラ
- `src/ui/` 画面
