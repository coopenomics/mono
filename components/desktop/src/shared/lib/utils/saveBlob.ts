/**
 * Сохранить файл на компьютер пайщика: браузер скачивает его под данным именем.
 * Единственное место, где стол создаёт ссылку на скачивание: архивы документов
 * (страница документа, реестр документов, рамка приложения) идут через него.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  URL.revokeObjectURL(url);
  document.body.removeChild(link);
}
