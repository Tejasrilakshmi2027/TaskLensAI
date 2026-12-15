from pathlib import Path

from dotenv import load_dotenv

from app.database import initialize


if __name__ == "__main__":
    load_dotenv(Path(__file__).resolve().parent / ".env")
    initialize()
    print("TaskLens database migrations are up to date.")
