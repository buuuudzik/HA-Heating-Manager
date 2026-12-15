"""Bridge authenticated Heating Manager dashboard cards to the add-on."""

import asyncio
import json

import aiohttp
import voluptuous as vol

from homeassistant.auth.permissions.const import POLICY_CONTROL, POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import callback


def allowed_widget_actions(message, user):
    zones = message.get("widgetZones") or []
    controllable = [
        zone["key"] for zone in zones
        if user.permissions.check_entity(zone["climate"], POLICY_READ)
        and user.permissions.check_entity(zone["climate"], POLICY_CONTROL)
    ]
    return {"mode": bool(zones) and len(controllable) == len(zones), "zones": controllable}


def readable_heaters(message, user):
    heaters = []
    for heater in message.get("widgetHeaters") or []:
        output = heater["output"]
        if not user.permissions.check_entity(output, POLICY_READ):
            continue
        safe = {key: heater.get(key) for key in
                ("name", "output", "minutes", "actual", "until", "stopping", "failed")}
        safe["canControl"] = user.permissions.check_entity(output, POLICY_CONTROL)
        # Do not expose the temperature, sensor or reason to restricted accounts.
        safe["blocked"] = "blocked" if heater.get("blocked") else None
        heaters.append(safe)
    return heaters


def restricted_view(message, user):
    if message is None:
        return None
    if message.get("widgetsAdminOnly"):
        return {"accessDenied": True}

    can_read = lambda entity: bool(entity) and user.permissions.check_entity(entity, POLICY_READ)
    heating = message.get("heating") or {}
    telemetry = heating.get("zones", {})
    zones = {}
    temperature_keys = ("vacationTemperature", "cozyMinimumTemperature", "cozyBoost")
    for zone in message.get("widgetZones") or []:
        key, climate = zone["key"], zone["climate"]
        if not can_read(climate):
            continue
        data = telemetry.get(key, {})
        safe = {name: data[name] for name in ("targetTemperature", "currentSetpoint", "mode", "powerStatus")
                if name in data}
        safe.update(name=zone["name"], climate=climate)
        sensor = zone.get("temperatureSensor")
        if can_read(sensor):
            safe["temperatureSensor"] = sensor
        settings = data.get("settings") or {}
        safe["settings"] = {name: settings[name] for name in temperature_keys if name in settings}
        valve = data.get("valve") or {}
        if can_read(valve.get("entity")):
            safe["valve"] = {name: valve[name] for name in ("entity", "kind", "state", "value", "unit") if name in valve}
        zones[key] = safe

    result = {key: message.get(key) for key in ("connected", "revision", "timeZone", "unit", "mode")}
    result.update(
        limited=True,
        widgetHeaters=readable_heaters(message, user),
        widgetActions=allowed_widget_actions(message, user),
        heating={"zones": zones},
        automation={"schedule": (message.get("automation") or {}).get("schedule", False)},
        modeHistory=message.get("modeHistory", []) if zones else [],
    )
    for field in ("schedule", "zoneOverrides"):
        result[field] = {key: value for key, value in (message.get(field) or {}).items() if key in zones}
    result["zoneSettings"] = {
        key: {name: value for name, value in settings.items() if name in (*temperature_keys, "scheduleGrouping")}
        for key, settings in (message.get("zoneSettings") or {}).items() if key in zones
    }
    outdoor = (heating.get("outdoorTemperature") or {}).get("entity")
    if can_read(outdoor):
        result["heating"]["outdoorTemperature"] = {"entity": outdoor}
    return result


async def async_setup(hass, config):
    """Share one subscription per Home Assistant instance."""
    subscribers = set()
    task = None
    state = None

    def connector():
        return aiohttp.UnixConnector(
            path=hass.config.path(".heating_manager", "cards.sock")
        )

    def broadcast(message):
        nonlocal state
        state = message
        for forward in tuple(subscribers):
            forward(message)

    async def stream():
        timeout = aiohttp.ClientTimeout(total=None, connect=5, sock_read=45)
        async with aiohttp.ClientSession(
            connector=connector(), timeout=timeout, read_bufsize=2 * 1024 * 1024
        ) as session:
            while True:
                try:
                    async with session.get("http://localhost/api/live") as response:
                        response.raise_for_status()
                        async for line in response.content:
                            if line.strip():
                                broadcast(json.loads(line))
                except (aiohttp.ClientError, TimeoutError, OSError, ValueError):
                    pass
                broadcast(None)
                await asyncio.sleep(2)

    @websocket_api.websocket_command({"type": "heating_manager/widget_info"})
    @callback
    def widget_info(hass, connection, msg):
        connection.send_result(msg["id"], {"accessVersion": 3})

    @websocket_api.websocket_command({"type": "heating_manager/subscribe"})
    @callback
    def subscribe(hass, connection, msg):
        nonlocal task, state
        message_id = msg["id"]

        def forward(message):
            result = message if connection.user.is_admin else restricted_view(message, connection.user)
            connection.send_message(websocket_api.event_message(message_id, result))

        def unsubscribe():
            nonlocal task, state
            subscribers.discard(forward)
            if not subscribers and task is not None:
                task.cancel()
                task = None
                state = None

        subscribers.add(forward)
        connection.subscriptions[message_id] = unsubscribe
        connection.send_result(message_id)
        forward(state)
        if task is None:
            task = hass.async_create_background_task(stream(), "Heating Manager state")

    @websocket_api.websocket_command({
        "type": "heating_manager/update",
        vol.Required("operation"): vol.In(["mode", "data", "zone-override", "heater-timer"]),
        vol.Required("body"): dict,
    })
    @websocket_api.async_response
    async def update(hass, connection, msg):
        operation = msg["operation"]
        user = connection.user
        body = msg["body"]
        if not user.is_admin and operation not in ("mode", "zone-override", "heater-timer"):
            connection.send_error(msg["id"], "unauthorized", "Administrator access is required.")
            return
        try:
            async with aiohttp.ClientSession(
                connector=connector(), timeout=aiohttp.ClientTimeout(total=20)
            ) as session:
                if not user.is_admin:
                    async with session.get("http://localhost/api/state") as response:
                        response.raise_for_status()
                        current = await response.json()
                    allowed = allowed_widget_actions(current, user)
                    if operation == "heater-timer":
                        permitted = any(
                            heater["output"] == body.get("output") and heater["canControl"]
                            for heater in readable_heaters(current, user)
                        )
                        keys = ("revision", "output", "action")
                    else:
                        permitted = allowed["mode"] if operation == "mode" else body.get("zone") in allowed["zones"]
                        keys = ("revision", "mode") if operation == "mode" else ("revision", "zone", "action")
                    if current.get("widgetsAdminOnly") or not permitted:
                        connection.send_error(msg["id"], "unauthorized", "This heating action is not permitted.")
                        return
                    if body.get("revision") != current["revision"]:
                        connection.send_error(msg["id"], "update_failed", "Heating settings changed. Refresh and retry.")
                        return
                    body = {key: body.get(key) for key in keys}
                async with session.post(
                    f"http://localhost/api/{operation}", json=body
                ) as response:
                    result = await response.json()
                    if response.status >= 400:
                        connection.send_error(msg["id"], "update_failed", result["error"])
                        return
        except (aiohttp.ClientError, TimeoutError, OSError, ValueError):
            connection.send_error(msg["id"], "unavailable", "Heating Manager jest niedostępny.")
            return
        connection.send_result(msg["id"], result if user.is_admin else restricted_view(result, user))

    async def stop(_event):
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, stop)
    websocket_api.async_register_command(hass, widget_info)
    websocket_api.async_register_command(hass, subscribe)
    websocket_api.async_register_command(hass, update)
    return True
