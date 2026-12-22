"""A released vault stays released."""


class TestVaultRuntimeGuards:
    def test_checkin_cannot_revive_triggered(self, client, auth):
        from tests.conftest import prepare_release_ready_vault

        prepare_release_ready_vault()
        body = {"password": "TestPass123!Long", "confirm": True}
        assert client.post("/vault/trigger", json=body, headers=auth).status_code == 200
        # Grace-cancel check-in must not revive a TRIGGERED vault.
        res = client.post("/heartbeat/checkin", headers=auth)
        assert res.status_code == 409
        assert client.get("/vault/status", headers=auth).json()["status"] == "triggered"

    def test_reset_status_rejected_in_production(self, client, auth):
        from unittest.mock import patch

        from config import get_settings

        with patch.object(get_settings(), "environment", "production"):
            res = client.post(
                "/vault/reset-status",
                json={"password": "TestPass123!Long", "confirm": True},
                headers=auth,
            )
            assert res.status_code == 404
