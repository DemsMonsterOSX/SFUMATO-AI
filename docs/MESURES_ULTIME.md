# Mesures du 2 décembre 2026 : E2, N1, C4, T4, L4 et version ultime

Une seule exécution par point. Paliers de 30 s. Aucun coût n'a été lu dans la facturation.

## 1. Processeurs (modèle de scoring seul, 1 thread, 3 exécutions, moyenne)

| Machine | lignes par seconde |
|---|---|
| e2-standard-4 | 75 690 |
| n1-standard-4 | 62 053 |
| c4-standard-8 | 222 843 |

## 2. GPU (même script, 6 questions, `ml/scale/llm_bench*.json`)

| Modèle | T4 jetons/s | L4 jetons/s | T4 réponse | L4 réponse |
|---|---|---|---|---|
| qwen2.5:7b-instruct | 23.3 | 53.1 | 1.8 s | 0.8 s |
| qwen2.5:14b-instruct | 16.6 | 27.3 | 3.4 s | 2.0 s |
| qwen3.8:27b | 2.9 | 30.0 | 13.2 s | 1.8 s |

La T4 est la campagne du 25-26 novembre (VM supprimée depuis). Versions d'Ollama et de pilote non vérifiées identiques.

## 3. Cluster intermédiaire C4 + N1 (`kafka_dec_*.json`)

| Configuration | palier tenu | consommé à saturation |
|---|---|---|
| 1 scorer sur N1-4 | 9 569 | 12 396 |
| 1 scorer sur C4-8 | 19 142 | 21 288 |
| 2 scorers C4 + N1 | 26 000 (paliers fins) | 24 807 |
| 4 scorers (brokers 3 et 4 ajoutés à la demande) | 44 000 | 45 658 |

`add-brokers` et `drop-brokers` ont été exécutés pour la première fois, avec succès.

## 4. Processus scorer sur un c4-standard-4 (cluster C4 + N1, 24 partitions)

| processus | palier tenu | consommé à saturation |
|---|---|---|
| 1 | 18 408 | 18 843 |
| 2 | 27 722 | 31 979 |
| 4 | 27 673 | 34 505 |
| 6 | aucun palier tenu | 20 158 |

Retenu : 2 processus par VM.

## 5. Version ultime : 3 brokers c4-standard-4 (réplication 3, ISR 2), workers c4-standard-4

| VM de scorers | E2 (25 nov.) tenu | Version ultime tenu sans retard accumulé | consommé maximal observé |
|---|---|---|---|
| 1 | 9 569 | **46 000** | 47 065 |
| 2 | 18 427 | **70 000** | 83 443 |
| 3 | 28 399 | **100 000** | 117 008 |

Les paliers des deux campagnes diffèrent, et le générateur de charge aussi (e2-standard-8 puis n2-standard-16). Le C4 est limité à 24 vCPU par région : 3 brokers + 3 workers.
Un worker avait tenu 27 722 flux/s dans l'essai de la section 4 contre 46 000 ici ; la différence de cluster en est la cause probable, non établie.

## 6. Mise à l'échelle automatique (`autoscale_dec.json`)

Charge constante de 80 000 flux/s pendant 330 s, 1 worker allumé au départ. 26 315 875 messages, 0 erreur, pic de retard 1 939 539, retard final 167.

| après le début | événement | retard |
|---|---|---|
| +37 s | démarrage de `sfumato-scorer-c4-2` | 1 064 243 |
| +133 s | démarrage de `sfumato-scorer-c4-3` | 1 175 291 |
| +587 s | arrêt de `sfumato-scorer-c4-3` | 134 |
| +840 s | arrêt de `sfumato-scorer-c4-2` | 266 |

## Limites

* Un point = une exécution, sans intervalle de confiance.
* Workers Spot : Google peut les reprendre.
* Le tableau de bord, MQTT et Qwen restent des points uniques. Flink n'a pas été reconfiguré ni testé sur le nouveau cluster, et le topic `conn-events` n'y existe pas.
* Coûts non mesurés.
