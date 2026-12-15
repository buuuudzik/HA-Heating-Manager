# Heating Manager for Home Assistant

[![Add Heating Manager repository to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Heating-Manager)

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/buuuudzik)

Heating Manager combines room-by-room heating schedules, radiator valve calibration, and temperature history in a Home Assistant app. The panel and dashboard cards support English and Polish. The panel follows your Home Assistant language by default and uses English when the profile language is unavailable or unsupported. Use **Settings → Interface language** to override it for the panel.

- Set weekly temperatures in 15-minute slots, group and copy days, and apply templates. Switch between Off, Schedule, Vacation, and Comfort. Configure suggestions based on outdoor temperature.
- Compare planned temperatures, thermostat setpoints, room measurements, outdoor temperature, and valve positions or heating demand. The schedule view includes zone comparisons, forecasts, and historical statistics by heating mode.
- Browse daily or weekly room, setpoint, and thermostat temperature history. Home Assistant Recorder supplies measurement history. The app logs mode changes from its first run.
- Calibrate supported thermostats against room sensors. View calibration corrections, retries, confirmation, and stale thermostat readings in the diagnostics card.

![Heating Manager schedule with thermostat setpoints and a room temperature chart](screenshots/en/schedule.png)

<details>
<summary>More screenshots</summary>

**Temperature history**

![Three rooms compared with room temperature, thermostat readings, and setpoints](screenshots/en/temperature-history.png)

**Diagnostics and calibration**

![Heating targets, thermostat decisions, and per-radiator calibration offsets](screenshots/en/calibration-diagnostics.png)

**Settings and backups**

![Heating automation controls, interface language selection, and the backup drop area](screenshots/en/settings.png)

</details>

Screenshots use simulated thermostat and sensor data.

## Install

1. Use the button above, then install **Heating Manager** from the app store on a Supervisor-managed Home Assistant installation.
2. Start the app and open its web UI. Under **Settings → Zones and entities**, add a zone and choose its thermostat and readings from Home Assistant's suggestions. You can also import a version 1 configuration by dropping [the example](examples/basic.json) or your own backup onto the backup area.
3. For an existing Node-RED installation, import your room configuration first. Set `migration.modeEntity` and `migration.scheduleEntity` to the existing helpers, then select **Import from Node-RED entities** to copy the active mode, schedule, and zone and suggestion settings. Do this while the source attributes are still available.
4. Review the schedule and entity readings. Stop the old Node-RED scheduling and calibration flows before enabling the equivalent controls in **Settings** and **Calibration**.

Use the **Guide (?)** button in the app header for worked examples, an explanation of the charts and heating modes, and troubleshooting steps.

## Zones and entities

Open **Settings → Zones and entities** to set the outdoor sensor and edit zone names, thermostats, room temperatures, and valve readings. Start typing an entity ID to see suggestions with friendly names, current states and units. To add a manually controlled reading, choose **Create helper**, enter a name and initial value, and save the zone or outdoor sensor. Home Assistant creates a persistent numeric helper. A physical thermostat comes from the device integration. Edit the active schedule, temperature presets, and day grouping under **Schedule**.

### Room overrides

In **Schedule**, open a room and choose **Force comfort · 4 h**, **Turn off · 24 h**, or **Turn off until resumed**. Forced comfort uses the room’s existing comfort rule: the higher of its comfort minimum and the scheduled temperature plus the configured boost. The override applies only to that room. **Return to global mode** clears it early, and timed overrides expire automatically. Global **Off** and pausing schedule automation take precedence. Overrides survive app restarts and are stored in the app’s runtime data.

## On-demand heaters / Grzejniki na żądanie

**On demand** controls each heater independently of the room schedule, even in Off mode. Assign a unique `switch` or `input_boolean` output, set 1–1440 minutes and add one or more signals. ON restarts the full timer, ON/OFF also stops it on OFF, and every update restarts it even on OFF. Choose the last option for buttons. A configured temperature sensor blocks and stops heating at or above the cutoff or when its reading is missing. A fresh signal is required after the block clears. Disabling or deleting a heater stops its timer and requests OFF. The backup includes settings, not live timers.

**Na żądanie** działa niezależnie od harmonogramu, również w trybie Wyłączone. Dla suszarki ustaw np. wyjście `switch.lazienka`, czas 30 min, czujkę w trybie ON oraz przycisk w trybie każdej aktualizacji. Każdy sygnał startu odlicza pełne 30 minut od nowa. W trybie ON/OFF sygnał OFF kończy grzanie, a w trybie każdej aktualizacji także OFF uruchamia licznik. Temperatura równa progowi lub wyższa oraz brak odczytu skonfigurowanego czujnika zatrzymują grzanie. Po odblokowaniu potrzebny jest nowy sygnał. Dezaktywacja lub usunięcie zatrzymuje licznik i zleca wyłączenie. Kopia zawiera ustawienia bez bieżących odliczań.

**Threshold with hysteresis** accepts a numeric sensor and a separate time limit for that input. For example, start above 80% humidity and stop below 60% or after 120 minutes, whichever comes first. Equality keeps the previous state. Automatic start signals cannot extend a threshold cycle. Only a reading below the low threshold rearms it after timeout or early stop. A high reading in the initial snapshot is not a new crossing.

**Próg z histerezą** ma osobny limit dla każdego wejścia liczbowego. Dla wilgotności wpisz 80 w polu **Włącz powyżej**, 60 w **Wyłącz poniżej** i 120 w **Limit (min)**. Wartość równa progowi nie przełącza grzejnika. Kolejne automatyczne sygnały startu nie wydłużają cyklu progowego. Po upływie limitu lub wcześniejszym wyłączeniu wskazanie musi spaść poniżej 60%, zanim ponowne przekroczenie 80% rozpocznie grzanie. Wysoki odczyt przy wczytaniu konfiguracji nie jest nowym przekroczeniem.

Use **Restart timer** to run for the full configured duration again. **Turn off early** ends only this cycle. The next input can start another one.

**Odlicz od nowa** przywraca pełny czas bez przerwy w grzaniu. **Wyłącz wcześniej** kończy tylko bieżący cykl. Kolejny sygnał może ponownie uruchomić grzejnik.

State changes arrive over WebSocket. The app checks enabled inputs every five seconds for identical reports when HA exposes a newer `last_reported` timestamp. Regular reports can keep extending heating. While Home Assistant is disconnected the app cannot switch off a relay. Overdue stops are retried on reconnection.

Zmiany stanu przychodzą przez WebSocket. Co 5 sekund aplikacja sprawdza powtarzane raporty aktywnych wejść, jeśli HA udostępnia nowszy znacznik `last_reported`. Regularne raporty mogą stale wydłużać grzanie. W czasie przerwy w połączeniu z HA aplikacja nie może wyłączyć przekaźnika. Po odzyskaniu połączenia ponawia zaległe wyłączenia.

## Calibration

Open **Calibration** to configure each thermostat independently. Select its climate entity, room reference sensor, and numeric correction entity provided by the device integration. Multiple thermostats can share a zone and reference sensor. You can leave a thermostat out of the list or disable only its entry. The calibration worker runs in a separate process with its own event handling, retry state, and global switch. Existing calibration entries from a previous app version or backup stay enabled unless they were explicitly disabled.

## Dashboard cards

Reload the dashboard after an add-on update to load the latest installed card. If the resource URL ends in `?v=…`, replace it once with `/local/heating_manager/heating-manager.js`.

Open **Widgets** in the app panel.

1. Select **Install widgets and integration** to copy the dashboard bundle and the custom integration to Home Assistant.
2. Select **Add to configuration.yaml** to add the commented `heating_manager:` entry. Restart Home Assistant to load the integration. The panel also provides the YAML for manual copying.
3. Add the resource URL shown in **Add the dashboard resource** as a JavaScript module in the dashboard settings. After updates, replace the previous URL with the displayed one.
4. Choose a card in **Configure a card**, preview it with your live data, and copy the generated YAML into a manual dashboard card.

| Type | View |
| --- | --- |
| `custom:heating-manager-demand` | One on-demand heater, remaining time, restart and early stop |
| `custom:heating-manager-schedule` | Heating schedule editor, live setpoints, and analysis |
| `custom:heating-manager-history` | Daily and weekly temperature charts |
| `custom:heating-manager-diagnostics` | Schedule decisions, calibration, and sensor health |

Choose **Widgets → On-demand heater** and select the output. The preview is read-only. Dashboard control requires read and control permissions on that output. After updating the integration, restart Home Assistant Core.

Wybierz **Widżety → Grzejnik na żądanie**, wskaż grzejnik i skopiuj YAML. Podgląd nie steruje urządzeniem. Na dashboardzie potrzebne są uprawnienia odczytu i sterowania wyjściem. Po aktualizacji integracji zrestartuj Home Assistant Core.

```yaml
type: custom:heating-manager-demand
output: switch.towel_warmer
```

Standard Home Assistant accounts can view the schedule and temperature charts for readable zones. A user can change a zone’s temporary heating mode if Home Assistant grants control of its thermostat. Changing the global mode requires access to control all configured thermostats. Schedule editing, sensor assignments and full diagnostics require an administrator. To restrict all cards, enable **Administrator-only dashboard cards** in Settings. After upgrading, use **Widgets** to get the current resource URL and check whether Home Assistant Core has loaded the integration. Configure Recorder to retain the measurement entities for the desired chart ranges. Schedule evaluation uses the Home Assistant time zone.

## Backups and configuration

Choose **Download configuration backup** to export the room and calibration configuration, current mode, schedules, templates, and suggestion settings. Import the JSON on another installation and enable the desired automation controls after checking the entity IDs. Imports start with both controls disabled. Home Assistant Supervisor backups can also preserve the app's runtime data, including its mode history and calibration tracking.

The app persists changes under `/data`. The app and dashboard cards read and edit schedules through Heating Manager. Home Assistant entities supply measurements and receive device commands.

## Local development

Run `npm ci`, `npm run build`, and `npm test` from `heating_manager/`. The server uses Node.js 24 in the app image.
