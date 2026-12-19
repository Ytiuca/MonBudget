# MonBudget — Gestion des Revenus, Dépenses & Récurrences

Application web statique (100 % autonome, sans serveur backend ni étape de compilation) conçue pour être hébergée directement sur **GitHub Pages** ou utilisée en local.

## Fonctionnalités principales

- **Sources de revenus & Dépenses** :
  - **Vie de tous les jours (ponctuel)** : courses, restaurants, loisirs, ventes ponctuelles, primes…
  - **Récurrences (abonnements, loyer, factures, salaire…)** : périodicité quotidienne, hebdomadaire, mensuelle (y compris *dernier jour du mois*) ou annuelle, avec date de début et date de fin optionnelle.
- **Tout est modifiable, avec gestion des exceptions sans altérer la base récurrente** :
  - Exemple : pour un salaire récurrent de **1 000 €**, cliquez sur **Modifier** sur l'échéance d'un mois précis et choisissez :
    1. **Uniquement cette échéance** *(ex : 1 200 € ce mois-ci, tout en conservant le 1 000 € récurrent pour tous les autres mois)*,
    2. **Cette échéance et toutes les suivantes** *(conserve tout l'historique passé à 1 000 € et fait évoluer le montant pour le futur)*,
    3. **Toute la série** *(met à jour l'ensemble de la règle)*,
    4. Ou **Ignorer uniquement cette échéance** / **Rétablir le montant de base**.
- **Modes de visualisation multiples & Graphiques interactifs** :
  - Bascule instantanée entre **Jour**, **Semaine**, **Mois**, **Année** et **Tout l'historique**.
  - Graphiques SVG interactifs (barres Revenus vs Dépenses, courbe de Trésorerie cumulée avec distinction réalisé / prévisionnel, anneau de répartition par catégorie, jauge Charges fixes vs Vie quotidienne).
  - **Calendrier financier** mensuel interactif jour par jour.
- **Historique intégral & Sauvegarde** :
  - Persistance locale automatique via **IndexedDB** (+ miroir `localStorage`) et journal des modifications.
  - Export / Import complet en **JSON** (sauvegarde portable entre appareils) et export **CSV** compatible Excel / LibreOffice.

---

## Lancer en local

Aucun outil de build (`npm`, `webpack`, etc.) n'est requis. Servez simplement le dossier avec un serveur HTTP statique, par exemple avec Python :

```bash
cd /home/romain/Documents/MoneyManager
python3 -m http.server 8080
```

Puis ouvrez `http://localhost:8080` dans votre navigateur.

---

## Déployer sur GitHub Pages (en 2 minutes)

L'application utilise exclusivement des chemins relatifs (`./...`) et inclut un fichier `.nojekyll`, ce qui la rend immédiatement prête pour GitHub Pages :

1. Initialisez le dépôt Git et poussez-le sur GitHub :
   ```bash
   git init
   git add .
   git commit -m "Initialisation de MonBudget"
   git branch -M main
   git remote add origin https://github.com/<VOTRE_PSEUDO>/<NOM_DU_REPO>.git
   git push -u origin main
   ```
2. Sur GitHub, ouvrez **Settings → Pages**.
3. Dans **Build and deployment** :
   - **Source** : `Deploy from a branch`
   - **Branch** : `main` / `/ (root)` puis cliquez sur **Save**.
4. Votre application sera accessible sur `https://<VOTRE_PSEUDO>.github.io/<NOM_DU_REPO>/` (et installable comme PWA sur mobile ou ordinateur !).

> **Note sur la confidentialité :** Sur GitHub Pages, le code de l'application est public mais **vos données financières restent 100 % stockées localement dans votre propre navigateur** (personne d'autre visitant l'URL ne voit vos données). Pensez à utiliser le bouton **Sauvegarder tout (.json)** dans *Catégories & Données* pour conserver une copie de secours ou transférer vos données d'un appareil à un autre.
# MonBudget
