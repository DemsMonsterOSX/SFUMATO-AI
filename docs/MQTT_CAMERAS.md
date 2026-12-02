# Caméras Meraki MV → MQTT → SFUMATO

## Chaîne

Caméras MV (réseau du site) → Mosquitto sur la VM du tableau de bord (TLS, port 8883) → abonné local du backend
(`backend/app/services/mqtt_feed.py`, port 1883 sur 127.0.0.1) → onglet « Physical Intrusion » et incidents.

## Installation reproductible

1. `.\scripts\gcp_mqtt.ps1 up -AllowIp <adresse publique du site>` : installe Mosquitto, crée le certificat (une seule fois),
   les deux comptes et leurs droits, ouvre le port 8883 à cette seule adresse.
2. `.\scripts\gcp_vm.ps1 update` : le backend reçoit `MQTT_SUB_PASSWORD`.
3. Dans le Dashboard Meraki (réseau du site) : créer le broker avec l'hôte affiché par le script, le port 8883, l'utilisateur
   `meraki`, le mot de passe de `secrets/mqtt-credentials.txt`, TLS, et le fichier `secrets/mqtt-ca.pem`.
4. Sur chaque caméra : activer MV Sense et choisir ce broker.
5. Copier `ml/physical/cameras.example.json` en `ml/physical/cameras.json` et y décrire les caméras (fichier hors git).

## Sécurité

* Le broker refuse les connexions anonymes. Le compte `meraki` peut seulement publier sous `merakimv/`, le compte `sfumato`
  peut seulement lire.
* Le pare-feu n'autorise qu'une adresse publique. Si elle change : `.\scripts\gcp_mqtt.ps1 allow -AllowIp <nouvelle adresse>`.
* Le certificat est auto-signé, valable 825 jours. Il n'est pas recréé par une nouvelle exécution du script.

## Constaté sur le lab (2 décembre 2026)

* Le test de connexion du formulaire Meraki a affiché une erreur, alors que les caméras se sont ensuite connectées et ont publié.
  La cause de l'erreur n'a pas été établie.
* Deux caméras MV22 publiaient luminosité, niveau sonore, détections et comptage de personnes.

## Limites

* Une personne comptée crée un incident, au plus un toutes les 10 minutes par caméra (`PHYSICAL_AUTO_INCIDENT=0` pour couper).
* Les valeurs MQTT sont gardées en mémoire : elles repartent de zéro au redémarrage du backend.
* Les images de la page sont des instantanés rafraîchis par le cloud Meraki, pas une vidéo continue.
