"""The web side of shared itineraries and travel documents (the rules are in shared.py).

  POST   /api/shared                          start sharing an itinerary           -> info (with the invitation)
  GET    /api/shared                          the shared trips I am in
  GET    /api/shared/{id}?since=V             the trip, if it changed since version V
  PUT    /api/shared/{id}                     save my edits (merged with the others')
  GET    /api/shared/invite/{invite}          who is asking me to join (no sign-in needed)
  POST   /api/shared/invite/{invite}          join
  POST   /api/shared/{id}/leave               leave
  DELETE /api/shared/{id}/members/{user}      the owner removes someone
  POST   /api/shared/{id}/invite              the owner makes a new link (the old one stops working)
  DELETE /api/shared/{id}                     the owner stops sharing

  GET    /api/trips/{ref}/files               the documents of a trip (ref: s:<shared id> or p:<trip id>)
  POST   /api/trips/{ref}/files               add one (the file is the request body; X-File-Name, X-Label, X-Code, X-Note, X-Day)
  GET    /api/files/{id}                      the file itself
  PATCH  /api/files/{id}                      change its label, code, note or name
  DELETE /api/files/{id}                      remove it
"""
import time
from typing import Optional
from urllib.parse import quote, unquote

from fastapi import Depends, HTTPException, Request, Response
from pydantic import BaseModel

from . import shared

_uploads = {}    # user id -> times of recent uploads, in memory (a restart clears it)
UPLOADS_PER_HOUR = 40


class ShareStart(BaseModel):
    doc: dict


class ShareSave(BaseModel):
    doc: dict
    base_version: int


class FileChange(BaseModel):
    label: Optional[str] = None
    code: Optional[str] = None
    note: Optional[str] = None
    name: Optional[str] = None
    day: Optional[str] = None


def register(app, get_conn, current_user):
    def guard(call):
        try:
            return call()
        except shared.Refused as err:
            raise HTTPException(err.status, str(err))

    @app.post("/api/shared", status_code=201)
    def share_start(body: ShareStart, user=Depends(current_user), conn=Depends(get_conn)):
        return guard(lambda: shared.create(conn, user, body.doc))

    @app.get("/api/shared")
    def share_mine(user=Depends(current_user), conn=Depends(get_conn)):
        return {"trips": shared.mine(conn, user["id"])}

    @app.get("/api/shared/invite/{invite}")
    def share_preview(invite: str, conn=Depends(get_conn)):
        return guard(lambda: shared.invite_preview(conn, invite))

    @app.post("/api/shared/invite/{invite}")
    def share_join(invite: str, user=Depends(current_user), conn=Depends(get_conn)):
        return guard(lambda: shared.join(conn, user, invite))

    @app.get("/api/shared/{trip_id}")
    def share_get(trip_id: str, since: Optional[int] = None, user=Depends(current_user), conn=Depends(get_conn)):
        return guard(lambda: shared.info(conn, trip_id, user["id"], since=since))

    @app.put("/api/shared/{trip_id}")
    def share_save(trip_id: str, body: ShareSave, user=Depends(current_user), conn=Depends(get_conn)):
        result = guard(lambda: shared.save(conn, trip_id, user, body.doc, body.base_version))
        return {**result, **guard(lambda: shared.info(conn, trip_id, user["id"], with_doc=False))}

    @app.post("/api/shared/{trip_id}/leave")
    def share_leave(trip_id: str, user=Depends(current_user), conn=Depends(get_conn)):
        guard(lambda: shared.leave(conn, trip_id, user["id"]))
        return {"ok": True}

    @app.delete("/api/shared/{trip_id}/members/{user_id}")
    def share_remove(trip_id: str, user_id: int, user=Depends(current_user), conn=Depends(get_conn)):
        guard(lambda: shared.remove_member(conn, trip_id, user["id"], user_id))
        return {"ok": True}

    @app.post("/api/shared/{trip_id}/invite")
    def share_new_link(trip_id: str, user=Depends(current_user), conn=Depends(get_conn)):
        return {"invite": guard(lambda: shared.new_invite(conn, trip_id, user["id"]))}

    @app.delete("/api/shared/{trip_id}")
    def share_stop(trip_id: str, user=Depends(current_user), conn=Depends(get_conn)):
        guard(lambda: shared.stop_sharing(conn, trip_id, user["id"]))
        return {"ok": True}

    # ----- documents -----

    @app.get("/api/trips/{ref}/files")
    def files_list(ref: str, user=Depends(current_user), conn=Depends(get_conn)):
        return {"files": guard(lambda: shared.list_files(conn, ref, user["id"])),
                "limits": {"file_mb": shared.MAX_FILE_BYTES // (1024 * 1024), "files": shared.MAX_FILES_PER_TRIP}}

    @app.post("/api/trips/{ref}/files", status_code=201)
    async def files_add(ref: str, request: Request, user=Depends(current_user), conn=Depends(get_conn)):
        recent = [t for t in _uploads.get(user["id"], []) if time.time() - t < 3600]
        if len(recent) >= UPLOADS_PER_HOUR:
            raise HTTPException(429, "That is a lot of uploads. Try again in a while.")
        declared = request.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > shared.MAX_FILE_BYTES + 1024:
            raise HTTPException(413, f"Files can be at most {shared.MAX_FILE_BYTES // (1024 * 1024)} MB.")
        data = b""
        async for chunk in request.stream():
            data += chunk
            if len(data) > shared.MAX_FILE_BYTES + 1024:
                raise HTTPException(413, f"Files can be at most {shared.MAX_FILE_BYTES // (1024 * 1024)} MB.")
        _uploads[user["id"]] = recent + [time.time()]

        def header(name, default=""):
            return unquote(request.headers.get(name, default))

        return guard(lambda: shared.add_file(conn, ref, user, header("x-file-name", "document"), data, header("x-label", "other"),
                                             header("x-code"), header("x-note"), header("x-day")))

    @app.get("/api/files/{file_id}")
    def file_get(file_id: str, user=Depends(current_user), conn=Depends(get_conn)):
        name, mime, data = guard(lambda: shared.read_file(conn, file_id, user["id"]))
        inline = mime.startswith("image/") or mime in ("application/pdf", "text/plain")
        headers = {
            "Content-Disposition": f"{'inline' if inline else 'attachment'}; filename*=UTF-8''{quote(name)}",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=3600",
        }
        if mime != "application/pdf":
            headers["Content-Security-Policy"] = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:"
        return Response(content=data, media_type=mime, headers=headers)

    @app.patch("/api/files/{file_id}")
    def file_change(file_id: str, body: FileChange, user=Depends(current_user), conn=Depends(get_conn)):
        guard(lambda: shared.update_file(conn, file_id, user["id"], body.model_dump(exclude_none=True)))
        return {"ok": True}

    @app.delete("/api/files/{file_id}")
    def file_delete(file_id: str, user=Depends(current_user), conn=Depends(get_conn)):
        guard(lambda: shared.delete_file(conn, file_id, user["id"]))
        return {"ok": True}
