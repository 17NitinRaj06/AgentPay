import argparse
import firebase_admin
from firebase_admin import auth, credentials


def main() -> None:
    parser = argparse.ArgumentParser(description="Set or clear AgentUPI owner claim")
    parser.add_argument("--uid", required=True, help="Firebase Auth UID")
    parser.add_argument("--project", default=None, help="GCP project id")
    parser.add_argument("--clear", action="store_true", help="Remove owner claim")
    args = parser.parse_args()

    if not firebase_admin._apps:
        cred = credentials.ApplicationDefault()
        options = {"projectId": args.project} if args.project else None
        firebase_admin.initialize_app(cred, options)

    user = auth.get_user(args.uid)
    claims = dict(user.custom_claims or {})
    if args.clear:
        claims.pop("owner", None)
    else:
        claims["owner"] = True
    auth.set_custom_user_claims(args.uid, claims)
    print(f"updated uid={args.uid} owner={claims.get('owner', False)}")


if __name__ == "__main__":
    main()
