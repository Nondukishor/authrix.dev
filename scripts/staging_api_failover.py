"""Drive one API process across a local writer switch controlled by the Docker drill."""
import asyncio
import os
from pathlib import Path
import secrets
import socket
import sys

from operations_regression import ROOT, call, expect


async def relay(reader, writer, target):
    upstream = None
    try:
        port = int(target.read_text())
        source, upstream = await asyncio.open_connection('127.0.0.1', port)

        async def copy(src, dst):
            while data := await src.read(65536):
                dst.write(data)
                await dst.drain()

        streams = [asyncio.create_task(copy(reader, upstream)), asyncio.create_task(copy(source, writer))]
        try:
            await asyncio.wait(streams, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for stream in streams:
                stream.cancel()
            await asyncio.gather(*streams, return_exceptions=True)
    except (OSError, ValueError):
        pass
    finally:
        if upstream:
            upstream.close()
        writer.close()


async def wait_for(predicate, label, timeout=40):
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        if await asyncio.to_thread(predicate):
            return
        await asyncio.sleep(.2)
    raise AssertionError(label)


async def main(work):
    env = os.environ.copy()
    for line in (ROOT / '.env').read_text().splitlines():
        if line and not line.startswith('#') and '=' in line:
            key, value = line.split('=', 1)
            env[key] = value
    admin = secrets.token_hex(32)
    password = os.environ['PGPASSWORD']
    server = await asyncio.start_server(lambda r, w: relay(r, w, work / 'writer'), '127.0.0.1', 0)
    writer_port = server.sockets[0].getsockname()[1]
    with socket.socket() as reservation:
        reservation.bind(('127.0.0.1', 0))
        api_port = reservation.getsockname()[1]
    env.update(
        DATABASE_URL=f'postgresql://postgres:{password}@127.0.0.1:{writer_port}/postgres',
        LISTEN_ADDR=f'127.0.0.1:{api_port}', ADMIN_API_TOKEN=admin,
    )
    async with server:
        api = await asyncio.create_subprocess_exec(
            str(ROOT / 'backend/target/debug/identity-api'), env=env,
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            def healthy():
                assert api.returncode is None, 'API exited during startup'
                try:
                    return call(api_port, 'GET', '/health')[0] == 200
                except OSError:
                    return False

            await wait_for(healthy, 'API startup timeout')
            headers = {'Authorization': 'Bearer ' + admin}

            async def request(method, path, body=None, headers=None):
                return await asyncio.to_thread(call, api_port, method, path, body, headers)

            tenant = expect(await request('POST', '/v1/tenants', {'slug': 'failover-fixture'}, headers), 201, 'tenant')[1]['id']
            user = expect(await request('POST', '/v1/users', {'tenant_id': tenant, 'username': 'fixture'}, headers), 201, 'user')[1]['id']
            credential = secrets.token_urlsafe(24)
            expect(await request('POST', '/v1/credentials/password',
                                 {'tenant_id': tenant, 'user_id': user, 'password': credential}, headers), 204, 'credential')
            login = {'tenant_id': tenant, 'username': 'fixture', 'password': credential}

            async def session():
                token = expect(await request('POST', '/v1/login', login), 200, 'login')[1]['access_token']
                return {'Authorization': 'Bearer ' + token}

            revoked, active = await session(), await session()
            expect(await request('POST', '/v1/logout', headers=revoked), 204, 'logout before promotion')
            expect(await request('GET', '/v1/me', headers=active), 200, 'active before promotion')
            (work / 'api-ready').touch()
            def promoted():
                assert not (work / 'aborted').exists(), 'Docker drill aborted before promotion'
                return (work / 'promoted').exists()

            await wait_for(promoted, 'promotion timeout', timeout=75)

            expect(await request('GET', '/v1/me', headers=active), 200, 'same API reads active session after switch')
            expect(await request('GET', '/v1/me', headers=revoked), 401, 'revocation survives switch')
            new_session = await session()
            expect(await request('GET', '/v1/me', headers=new_session), 200, 'new session is written after switch')
            assert api.returncode is None, 'original API process exited'
            print('PASS: same API process and pool read and wrote through the switched endpoint; revoked session stayed denied')
        finally:
            if api.returncode is None:
                api.terminate()
                await asyncio.wait_for(api.wait(), 10)


if __name__ == '__main__':
    asyncio.run(main(Path(sys.argv[1])))
