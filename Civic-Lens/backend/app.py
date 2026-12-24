"""
CivicLens - Smart Civic Issue Reporting and Management System
Main Flask Application Entry Point.

Run locally with:
    python backend/app.py
"""

import sys
from pathlib import Path

# Ensure project root is on sys.path whether run as `python backend/app.py` or module
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from flask import Flask, jsonify, send_from_directory
from werkzeug.exceptions import HTTPException, RequestEntityTooLarge

from backend.config import Config, DATABASE_PATH, FRONTEND_FOLDER, UPLOAD_FOLDER
from backend.db import close_db
from backend.routes.admin_routes import admin_bp
from backend.routes.auth_routes import auth_bp
from backend.routes.complaint_routes import complaint_bp
from backend.routes.public_routes import public_bp
from backend.routes.worker_routes import worker_bp
from database.init_db import init_database


def create_app() -> Flask:
    app = Flask(
        __name__,
        static_folder=str(FRONTEND_FOLDER),
        static_url_path="",
    )
    app.config.from_object(Config)

    # Ensure database & uploads folder exist on startup
    UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)
    init_database(DATABASE_PATH)

    # Teardown DB connection per request
    app.teardown_appcontext(close_db)

    # Register API blueprints
    app.register_blueprint(auth_bp)
    app.register_blueprint(public_bp)
    app.register_blueprint(complaint_bp)
    app.register_blueprint(admin_bp)
    app.register_blueprint(worker_bp)

    # Serve uploaded evidence images safely
    @app.route("/uploads/<path:filename>")
    def serve_upload(filename: str):
        return send_from_directory(str(UPLOAD_FOLDER), filename)

    # Clean HTML page routes
    @app.route("/")
    def index_page():
        return send_from_directory(str(FRONTEND_FOLDER), "index.html")

    @app.route("/about")
    def about_page():
        return send_from_directory(str(FRONTEND_FOLDER), "about.html")

    @app.route("/report")
    def report_page():
        return send_from_directory(str(FRONTEND_FOLDER), "report.html")

    @app.route("/track")
    def track_page():
        return send_from_directory(str(FRONTEND_FOLDER), "track.html")

    @app.route("/login")
    def login_page():
        return send_from_directory(str(FRONTEND_FOLDER), "login.html")

    @app.route("/citizen")
    def citizen_page():
        return send_from_directory(str(FRONTEND_FOLDER), "citizen.html")

    @app.route("/admin")
    def admin_page():
        return send_from_directory(str(FRONTEND_FOLDER), "admin.html")

    @app.route("/worker")
    def worker_page():
        return send_from_directory(str(FRONTEND_FOLDER), "worker.html")

    # JSON error handlers
    @app.errorhandler(RequestEntityTooLarge)
    def handle_file_too_large(err):
        return jsonify({"error": "Uploaded image is too large. Maximum allowed size is 8 MB."}), 413

    @app.errorhandler(404)
    def handle_not_found(err):
        return jsonify({"error": "Requested resource not found."}), 404

    @app.errorhandler(500)
    def handle_server_error(err):
        return jsonify({"error": "An unexpected server error occurred."}), 500

    @app.errorhandler(HTTPException)
    def handle_http_exception(err):
        return jsonify({"error": err.description}), err.code

    return app


app = create_app()

if __name__ == "__main__":
    print("=" * 60)
    print(" CivicLens Server Running")
    print(" Open http://127.0.0.1:5000 in your browser")
    print("=" * 60)
    app.run(host="127.0.0.1", port=5000, debug=True)
