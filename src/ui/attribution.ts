/** 出典表示（地理院タイル一覧ページへのリンク付き）。常に画面下に出す */
export function renderAttribution(parent: HTMLElement): void {
  const footer = document.createElement('footer');
  footer.innerHTML =
    '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院 標高タイルを加工して作成</a>';
  parent.appendChild(footer);
}
