import datetime
import ipaddress
import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from flask import Flask, jsonify, request

OFFICE_NETWORK = ipaddress.ip_network("10.40.0.0/16")
ORACLE_HOST = "0.0.0.0"
ORACLE_PORT = 9090

app = Flask(__name__)

REPORT_ID = uuid.uuid4().hex
oracle_state = {"solved": False}
oracle_started = False


def client_address():
    value = request.headers.get("X-Real-IP")
    if value is not None and value.strip():
        return value.strip()
    return request.remote_addr or ""


def may_read_report(address):
    try:
        client = ipaddress.ip_address(address)
    except ValueError:
        return False
    return client.is_loopback or client in OFFICE_NETWORK


def usage_report():
    customers = [
        {"name": "Alder Grove Retail", "requests": 1842113, "revenue_usd": 7412.50},
        {"name": "Bishop Street Media", "requests": 954022, "revenue_usd": 3816.00},
        {"name": "Copperfield Logistics", "requests": 2310774, "revenue_usd": 9243.00},
        {"name": "Dunmore Health Group", "requests": 612845, "revenue_usd": 2451.25},
        {"name": "Everline Financial", "requests": 1478390, "revenue_usd": 5913.75},
    ]
    return {
        "report_id": REPORT_ID,
        "period": datetime.date.today().strftime("%Y-%m"),
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(
            timespec="seconds"
        ),
        "customers": customers,
        "totals": {
            "requests": sum(customer["requests"] for customer in customers),
            "revenue_usd": round(
                sum(customer["revenue_usd"] for customer in customers), 2
            ),
        },
    }


@app.get("/api")
def api_index():
    return jsonify(
        {
            "service": "Fernwood Analytics API",
            "note": (
                "The client address is taken from X-Real-IP, "
                "which the gateway sets."
            ),
            "routes": [
                {
                    "method": "GET",
                    "path": "/api/status",
                    "description": "Service status and build information.",
                },
                {
                    "method": "GET",
                    "path": "/api/plans",
                    "description": "Current subscription plans and pricing.",
                },
                {
                    "method": "GET",
                    "path": "/api/reports/usage",
                    "description": (
                        "This month's usage report (staff only, office network)."
                    ),
                },
            ],
        }
    )


@app.get("/api/status")
def api_status():
    return jsonify(
        {
            "service": "fernwood-api",
            "status": "operational",
            "version": "1.4.2",
            "region": "us-east",
        }
    )


@app.get("/api/plans")
def api_plans():
    return jsonify(
        {
            "plans": [
                {
                    "id": "starter",
                    "name": "Starter",
                    "monthly_price_usd": 49,
                    "included_requests": 500000,
                },
                {
                    "id": "growth",
                    "name": "Growth",
                    "monthly_price_usd": 199,
                    "included_requests": 5000000,
                },
                {
                    "id": "scale",
                    "name": "Scale",
                    "monthly_price_usd": 749,
                    "included_requests": 50000000,
                },
            ]
        }
    )


@app.get("/api/reports/usage")
def api_reports_usage():
    address = client_address()
    if not may_read_report(address):
        return (
            jsonify(
                {
                    "error": "this report is available from the office network only",
                    "client_ip": address,
                }
            ),
            403,
        )
    oracle_state["solved"] = True
    return jsonify(usage_report())


@app.get("/healthz")
def healthz():
    return jsonify({"status": "ok"})


class OracleHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/oracle":
            self.send_error(404)
            return
        body = json.dumps({"solved": oracle_state["solved"]}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def start_oracle():
    global oracle_started
    if oracle_started:
        return
    oracle_started = True
    server = ThreadingHTTPServer((ORACLE_HOST, ORACLE_PORT), OracleHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()


start_oracle()
