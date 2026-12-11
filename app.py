import mimetypes
from flask import Flask, send_from_directory

mimetypes.add_type("text/javascript", ".js")   # Windows sometimes gets this wrong
app = Flask(__name__)

@app.route("/")
def home():
    return send_from_directory(app.static_folder, "index.html")

@app.route("/survey")
def survey():
    return send_from_directory(app.static_folder, "survey.html")


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000)
