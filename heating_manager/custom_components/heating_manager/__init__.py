"""Bridge authenticated Heating Manager dashboard cards to the add-on."""

import asyncio
import json

import aiohttp
import voluptuous as vol

from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import callback


def restricted_view(message, user):
    if message is None:
        return None
    if message.get("widgetsAdminOnly"):
        return {"accessDenied": True}
    zones = {}
    for key, zone in (message.get("heating") or {}).get("zones", {}).items():
        climate = zone.get("climate")
        sensor = zone.get("temperatureSensor")
        if not climate or not user.permissions.check_entity(climate, POLICY_READ):
            continue
        zones[key] = {"name": zone.get("name") or key, "climate": climate}
        if sensor and user.permissions.check_entity(sensor, POLICY_READ):
            zones[key]["temperatureSensor"] = sensor
    return {"limited": True, "timeZone": message.get("timeZone"), "unit": message.get("unit"),
            "heating": {"zones": zones}}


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
        connection.send_result(msg["id"], {"accessVersion": 1})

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

    @websocket_api.require_admin
    @websocket_api.websocket_command({
        "type": "heating_manager/update",
        vol.Required("operation"): vol.In(["mode", "data", "zone-override"]),
        vol.Required("body"): dict,
    })
    @websocket_api.async_response
    async def update(hass, connection, msg):
        operation = msg["operation"]
        try:
            async with aiohttp.ClientSession(
                connector=connector(), timeout=aiohttp.ClientTimeout(total=20)
            ) as session:
                async with session.post(
                    f"http://localhost/api/{operation}", json=msg["body"]
                ) as response:
                    result = await response.json()
                    if response.status >= 400:
                        connection.send_error(msg["id"], "update_failed", result["error"])
                        return
        except (aiohttp.ClientError, TimeoutError, OSError, ValueError):
            connection.send_error(msg["id"], "unavailable", "Heating Manager jest niedostępny.")
            return
        connection.send_result(msg["id"], result)

    async def stop(_event):
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, stop)
    websocket_api.async_register_command(hass, widget_info)
    websocket_api.async_register_command(hass, subscribe)
    websocket_api.async_register_command(hass, update)
    return True
