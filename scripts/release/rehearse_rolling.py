#!/usr/bin/env python3
"""Exercise candidate cutover and recovery on a disposable Docker Compose stack."""
import concurrent.futures
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from rolling_runtime import candidate_compose, encode_compose_overlay, route_backend

ROOT = Path(__file__).resolve().parents[2]
APP_SOURCE = Path(__file__).with_name('rehearsal') / 'app.py'
DOCKER_LABEL = 'com.sellersho.test-run'


def run(args, *, capture=False, input_text=None, check=True):
    result = subprocess.run(args, input=input_text, text=True, capture_output=True, timeout=180)
    if check and result.returncode:
        error = (result.stderr or result.stdout or 'command failed')[-1200:]
        for secret in ('synthetic-only-',):
            error = error.replace(secret, '[redacted]')
        raise RuntimeError(error)
    return result.stdout if capture else result.returncode


def json_http(url, body=None, timeout=15):
    data = None if body is None else json.dumps(body).encode()
    request = Request(url, data=data, headers={'Content-Type': 'application/json'} if data else {})
    try:
        with urlopen(request, timeout=timeout) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        try:
            return error.code, json.load(error)
        finally:
            error.close()


def wait_json(url, predicate, timeout=35):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            status, value = json_http(url, timeout=2)
            if predicate(status, value):
                return value
        except (OSError, URLError, TimeoutError):
            pass
        time.sleep(0.4)
    raise RuntimeError('rehearsal HTTP readiness timed out')


def inspect(name):
    return json.loads(run(['docker', 'inspect', name], capture=True))[0]


def port(container, target):
    name = container.get('Name', '').lstrip('/')
    deadline = time.monotonic() + 12
    items = []
    while time.monotonic() < deadline:
        fresh = inspect(name)
        items = fresh.get('NetworkSettings', {}).get('Ports', {}).get(f'{target}/tcp') or []
        if len(items) == 1 and items[0].get('HostIp') == '127.0.0.1' and items[0].get('HostPort'):
            return int(items[0]['HostPort'])
        time.sleep(0.25)
    container = fresh
    items = container.get('NetworkSettings', {}).get('Ports', {}).get(f'{target}/tcp') or []
    if len(items) != 1 or items[0].get('HostIp') != '127.0.0.1' or not items[0].get('HostPort'):
        detail = {'ports': items, 'bindings': container.get('HostConfig', {}).get('PortBindings'),
                  'state': container.get('State', {}).get('Status'), 'name': container.get('Name')}
        logs = ''
        if container.get('State', {}).get('Status') != 'running':
            logs = run(['docker', 'logs', '--tail', '30', container.get('Name', '').lstrip('/')],
                       capture=True, check=False)
        raise RuntimeError('rehearsal service port mapping failed closed: ' + repr(detail) + '\n' + logs[-1200:])
    return int(items[0]['HostPort'])


def write_config(path, value):
    with open(path, 'w', encoding='utf-8') as stream:
        stream.write(value)
        stream.flush()
        os.fsync(stream.fileno())


def free_port():
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        return listener.getsockname()[1]


def main():
    token = secrets.token_hex(6)
    project = 'sellersho-roll-' + token
    password = 'synthetic-only-' + secrets.token_hex(12)
    label = {DOCKER_LABEL: token}
    with tempfile.TemporaryDirectory(prefix='sellersho-roll-') as temp:
        base = Path(temp) / 'compose.json'
        nginx = Path(temp) / 'nginx.conf'
        image = 'sellersho-roll-app:' + token
        config = {
            'services': {
                'db': {
                    'image': 'postgres:16-alpine',
                    'environment': {'POSTGRES_PASSWORD': password, 'POSTGRES_USER': 'postgres', 'POSTGRES_DB': 'postgres'},
                    'tmpfs': ['/var/lib/postgresql/data:rw,size=512m'],
                    'healthcheck': {'test': ['CMD-SHELL', 'pg_isready -U postgres'], 'interval': '1s', 'timeout': '2s', 'retries': 30},
                    'labels': label,
                },
                'backend': {
                    'image': image,
                    'build': {'context': str(APP_SOURCE.parent), 'dockerfile': 'Dockerfile', 'labels': label},
                    'container_name': 'sellersho_roll_backend_' + token,
                    'command': ['python', '/app/server'],
                    'environment': {'PGHOST': 'db', 'PGUSER': 'postgres', 'PGPASSWORD': password,
                                    'PGDATABASE': 'postgres', 'RELEASE_COMMIT': 'synthetic-old',
                                    'READY': '1', 'FAIL_HEALTH': '0'},
                    'volumes': [{'type': 'bind', 'source': str(APP_SOURCE), 'target': '/app/server', 'read_only': True}],
                    'ports': [f'127.0.0.1:{free_port()}:8080'],
                    'expose': ['8080'],
                    'depends_on': {'db': {'condition': 'service_healthy'}},
                    'labels': label,
                },
                'fake-gateway': {
                    'image': image,
                    'command': ['python', '/app/server', '--gateway'],
                    'environment': {'PGHOST': 'db', 'PGUSER': 'postgres', 'PGPASSWORD': password,
                                    'PGDATABASE': 'postgres', 'RELEASE_COMMIT': 'fake-provider'},
                    'volumes': [{'type': 'bind', 'source': str(APP_SOURCE), 'target': '/app/server', 'read_only': True}],
                    'expose': ['8082'],
                    'depends_on': {'db': {'condition': 'service_healthy'}},
                    'labels': label,
                },
                'frontend': {
                    'image': 'nginx:alpine@sha256:df221db836e1754089190208cee7eeda94f233197056426eda74a43ab1abeac2',
                    'container_name': 'sellersho_roll_frontend_' + token,
                    'ports': [f'127.0.0.1:{free_port()}:80'],
                    'volumes': [f'{nginx}:/etc/nginx/conf.d/default.conf:ro'],
                    'depends_on': {'backend': {'condition': 'service_started'}},
                    'labels': label,
                },
            },
            # Docker Desktop drops published-port bindings on internal networks.
            # This dedicated project has only synthetic fixtures and fake gateway.
            'networks': {'default': {'labels': label}},
        }
        write_config(base, json.dumps(config))
        write_config(nginx, 'server { listen 80; location /api/ { proxy_pass http://backend:8080/api/; } }\n')
        cmd = ['docker', 'compose', '--project-directory', temp, '-p', project, '-f', str(base)]

        def compose(*args, capture=False):
            return run(cmd + list(args), capture=capture)

        def candidate(name, version, ready='1', fail_health='0'):
            merged = json.loads(compose('config', '--format', 'json', capture=True))
            overlay = candidate_compose(merged, candidate_name=name, image=image,
                                        binary_path=str(APP_SOURCE), host_port=free_port())
            service = overlay['services'][name]
            service['environment'].update({'RELEASE_COMMIT': version, 'READY': ready, 'FAIL_HEALTH': fail_health})
            overlay_path = Path(temp) / (name + '.json')
            write_config(overlay_path, encode_compose_overlay(overlay))
            compose('-f', str(overlay_path), 'config', '--quiet')
            compose('-f', str(overlay_path), 'up', '-d', '--no-deps', name)
            return port(inspect(name), 8080), overlay_path

        try:
            compose('up', '-d', '--build', 'db', 'backend', 'fake-gateway', 'frontend')
            front_name = 'sellersho_roll_frontend_' + token
            front_port = port(inspect(front_name), 80)
            old_url = f'http://127.0.0.1:{front_port}'
            wait_json(old_url + '/api/ready', lambda s, b: s == 200 and b.get('status') == 'ok')

            failed_name = 'drup_backend_candidate_111111111111'
            failed_port, failed_overlay = candidate(failed_name, 'synthetic-not-ready', ready='0')
            wait_json(f'http://127.0.0.1:{failed_port}/api/version', lambda s, b: s == 200)
            status, _ = json_http(f'http://127.0.0.1:{failed_port}/api/ready')
            if status != 503 or 'backend:8080' not in nginx.read_text(encoding='utf-8'):
                raise RuntimeError('failed candidate changed the active route')
            compose('-f', str(failed_overlay), 'rm', '-f', '-s', failed_name)
            print('PASS: unready candidate refused before traffic shift')

            status, _ = json_http(old_url + '/api/checkout', {'request_id': 'checkout-rehearsal', 'order_id': 'order-rehearsal'})
            if status != 200:
                raise RuntimeError('synthetic checkout setup failed')
            with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
                pending = [
                    pool.submit(json_http, old_url + '/api/signup',
                                {'request_id': 'signup-rehearsal', 'user_id': 'user-rehearsal', 'delay_ms': 6500}),
                    pool.submit(json_http, old_url + '/api/checkout',
                                {'request_id': 'checkout-rehearsal', 'order_id': 'order-rehearsal', 'delay_ms': 6500}),
                    pool.submit(json_http, old_url + '/api/payment/callback',
                                {'event_id': 'callback-rehearsal', 'order_id': 'order-rehearsal', 'delay_ms': 6500}),
                ]
                time.sleep(0.4)
                active_name = 'drup_backend_candidate_222222222222'
                active_port, active_overlay = candidate(active_name, 'synthetic-good')
                wait_json(f'http://127.0.0.1:{active_port}/api/ready', lambda s, b: s == 200 and b.get('status') == 'ok')
                expected = {'commit': 'synthetic-good', 'routesHash': 'synthetic-contract-v1'}
                version = wait_json(f'http://127.0.0.1:{active_port}/api/version', lambda s, b: s == 200)
                if version != expected:
                    raise RuntimeError('candidate release identity did not match')
                routed, count = route_backend(nginx.read_text(encoding='utf-8'), active_name)
                if count != 1:
                    raise RuntimeError('candidate route replacement count was unexpected')
                write_config(nginx, routed)
                compose('exec', '-T', 'frontend', 'nginx', '-t')
                compose('exec', '-T', 'frontend', 'nginx', '-s', 'reload')
                got = wait_json(old_url + '/api/version', lambda s, b: s == 200 and b.get('commit') == 'synthetic-good')
                if got.get('routesHash') != expected['routesHash']:
                    raise RuntimeError('frontend did not route to the verified candidate')
                for future in pending:
                    result_status, result = future.result(timeout=12)
                    if result_status != 200:
                        raise RuntimeError('in-flight request failed across Nginx reload')
                for url, body in [
                    (old_url + '/api/signup', {'request_id': 'signup-rehearsal', 'user_id': 'user-rehearsal'}),
                    (old_url + '/api/checkout', {'request_id': 'checkout-rehearsal', 'order_id': 'order-rehearsal'}),
                    (old_url + '/api/payment/callback', {'event_id': 'callback-rehearsal', 'order_id': 'order-rehearsal'}),
                ]:
                    retry_status, _ = json_http(url, body)
                    if retry_status != 200:
                        raise RuntimeError('idempotent retry failed after cutover')
                counts = wait_json(old_url + '/api/counts', lambda s, b: s == 200)
                if counts.get('counts') != '1:1:1:1:1':
                    raise RuntimeError('signup, checkout, provider, or callback writes were lost or duplicated')
                print('PASS: in-flight signup, checkout, and fake payment callback completed once across cutover')

                bad_name = 'drup_backend_candidate_333333333333'
                bad_port, bad_overlay = candidate(bad_name, 'synthetic-bad', fail_health='1')
                wait_json(f'http://127.0.0.1:{bad_port}/api/ready', lambda s, b: s == 200 and b.get('status') == 'ok')
                bad_route, _ = route_backend(nginx.read_text(encoding='utf-8'), bad_name)
                write_config(nginx, bad_route)
                compose('exec', '-T', 'frontend', 'nginx', '-t')
                compose('exec', '-T', 'frontend', 'nginx', '-s', 'reload')
                status, _ = json_http(old_url + '/api/health')
                if status != 503:
                    raise RuntimeError('post-shift candidate failure was not detected')
                recovered, _ = route_backend(nginx.read_text(encoding='utf-8'), active_name)
                write_config(nginx, recovered)
                compose('exec', '-T', 'frontend', 'nginx', '-t')
                compose('exec', '-T', 'frontend', 'nginx', '-s', 'reload')
                wait_json(old_url + '/api/health', lambda s, b: s == 200 and b.get('status') == 'ok')
                recovered_version = wait_json(old_url + '/api/version', lambda s, b: s == 200)
                if recovered_version.get('commit') != 'synthetic-good':
                    raise RuntimeError('rollback did not restore the last healthy release')
                recovered_counts = wait_json(old_url + '/api/counts', lambda s, b: s == 200)
                if recovered_counts.get('counts') != '1:1:1:1:1':
                    raise RuntimeError('rollback lost or duplicated synthetic writes')
                print('PASS: failed post-shift candidate rolled back with all writes conserved')
                compose('-f', str(active_overlay), 'stop', active_name)
                compose('-f', str(bad_overlay), 'stop', bad_name)
        finally:
            containers = run(['docker', 'ps', '-aq', '--filter', 'label=com.docker.compose.project=' + project],
                             capture=True).splitlines()
            for container_id in containers:
                item = inspect(container_id)
                labels = item.get('Config', {}).get('Labels', {})
                if labels.get(DOCKER_LABEL) != token or labels.get('com.docker.compose.project') != project:
                    raise RuntimeError('rehearsal cleanup identity mismatch; refused cleanup')
            compose('down', '--volumes', '--remove-orphans')
            remaining = run(['docker', 'ps', '-aq', '--filter', 'label=com.docker.compose.project=' + project],
                            capture=True).splitlines()
            if remaining:
                raise RuntimeError('rehearsal cleanup left an owned container behind')
            image_info = json.loads(run(['docker', 'image', 'inspect', image], capture=True))[0]
            if image_info.get('Config', {}).get('Labels', {}).get(DOCKER_LABEL) != token:
                raise RuntimeError('rehearsal image identity mismatch; refused image cleanup')
            run(['docker', 'image', 'rm', image])
            print('PASS: isolated Compose stack cleanup verified')


if __name__ == '__main__':
    main()
