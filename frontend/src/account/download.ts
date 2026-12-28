// Téléchargement d'un fichier fabriqué dans le navigateur.

// requires : exécuté dans un navigateur ; `fileName` est un nom fixé par le code, jamais une
//            donnée de l'utilisateur.
// assigns  : crée une adresse `blob:` le temps du téléchargement.
// ensures  : le navigateur enregistre `data` en JSON indenté. L'adresse `blob:` ne contient ni
//            donnée ni jeton, n'est lisible que par cette origine, et est libérée aussitôt.
export function downloadJson(data: unknown, fileName: string): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Au tour suivant de la boucle d'événements : le téléchargement a alors pris le relais.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
