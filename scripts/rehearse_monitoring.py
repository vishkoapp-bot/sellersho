"""Exercise the HTTPS boundary without publishing any ports or contacting a CA."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
HOST = 'monitoring.sellersho.com'
IMAGE = 'caddy:2-alpine'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--collectors', action='store_true',
                        help='Also test real local Grafana and Prometheus images with disposable data')
    parser.add_argument('--grafana', action='store_true', help='Test real Grafana without Prometheus')
    options = parser.parse_args()
    collectors = options.collectors or options.grafana
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        compose = ['docker', 'compose', '-p', 'moncheck' + secrets.token_hex(4),
                   '-f', str(base / 'compose.json')]

        def run(*args, **kwargs):
            return subprocess.run(compose + list(args), check=True, capture_output=True,
                                  text=True, timeout=80, **kwargs).stdout.strip()

        password = secrets.token_urlsafe(25)
        hashed = subprocess.run(['docker', 'run', '--pull=never', '--rm', '-i', IMAGE,
                                 'caddy', 'hash-password', '--bcrypt-cost', '10'],
                                input=password + '\n', text=True, capture_output=True, check=True)
        (base / 'auth').write_text('viewer ' + hashed.stdout.strip() + '\n')
        source = (ROOT / 'Caddyfile').read_text(encoding='utf8')
        start = source.index('https://' + HOST)
        site = source[start:source.index('\n:443 {', start)].replace('issuer acme', 'issuer internal')
        (base / 'edge').write_text('''{
    admin off
    skip_install_trust
}
https://sellersho.com {
    tls internal
    respond "primary"
}
''' + site)
        (base / 'fake').write_text('''{
    admin off
}
:3000 {
    @leak header Authorization *
    respond @leak 403
    @spoof header X-WEBAUTH-USER *
    respond @spoof 403
    @secure header X-Forwarded-Proto https
    respond @secure "grafana-login"
    respond 400
}
''')
        def service(path, *mounts):
            return dict(image=IMAGE, pull_policy='never', network_mode='none',
                        command=['caddy','run','--config','/etc/caddy/Caddyfile'],
                        volumes=[path.as_posix()+':/etc/caddy/Caddyfile:ro', *mounts])
        edge = service(base/'edge','sock:/run/monitoring:ro')
        gateway = service(ROOT/'ops/observability/gateway.Caddyfile','sock:/run/monitoring',
                          (base/'auth').as_posix()+':/run/secrets/monitoring-auth:ro')
        gateway.update(read_only=True, cap_drop=['ALL'], security_opt=['no-new-privileges:true'])
        fake = service(base/'fake')
        fake.update(network_mode='service:gateway')
        services = dict(edge=edge, gateway=gateway, fake=fake)
        if collectors:
            # Read only the pinned images and Grafana settings. Do not inherit host
            # networking, ports, persistent storage, or the project's .env.
            admin = secrets.token_urlsafe(28)
            obs = ROOT / 'ops/observability'
            (base/'empty.env').touch()
            cfg = json.loads(subprocess.check_output([
                'docker', 'compose', '--env-file', str(base/'empty.env'),
                '-f', str(ROOT/'docker-compose.observability.yml'),
                'config', '--no-consistency', '--format', 'json'],
                env={**os.environ, 'GRAFANA_ADMIN_PASSWORD': admin}, stderr=subprocess.PIPE))
            grafana = cfg['services']['grafana']
            prom = cfg['services']['prometheus']
            del services['fake']
            services['grafana'] = dict(
                image=grafana['image'], pull_policy='never', network_mode='service:gateway',
                environment=grafana['environment'], healthcheck=grafana['healthcheck'],
                volumes=[(obs/'grafana/provisioning').as_posix()+':/etc/grafana/provisioning:ro',
                         (obs/'dashboard.json').as_posix()+':/etc/grafana/dashboards/sellersho-capacity.json:ro'])
            if options.collectors:
                services['prometheus'] = dict(
                    image=prom['image'], pull_policy='never', network_mode='service:gateway',
                    command=prom['command'], healthcheck=prom['healthcheck'],
                    volumes=[(obs/name).as_posix()+':/etc/prometheus/'+name+':ro'
                             for name in ('prometheus.yml', 'alerts.yml')])
        (base/'compose.json').write_text(json.dumps(dict(services=services,volumes=dict(sock={}))))
        def probe(path, host=HOST, auth=None, port=443, *, session=False, body=None):
            url = ('https' if port == 443 else 'http')+'://'+host+path
            args = ['exec','-T','edge','curl','--noproxy','*','--silent','--show-error',
                    '--retry','4','--retry-connrefused','--max-time','5',
                    '--resolve',f'{host}:{port}:127.0.0.1','--cacert',
                    '/data/caddy/pki/authorities/local/root.crt','-H','X-WEBAUTH-USER: spoof',
                    '-w','|%{http_code}','--config','-',url]
            if session:
                args += ['-b','/tmp/session','-c','/tmp/session']
            # Pass the temporary credentials only through curl's stdin.
            config = ('user = "viewer:'+auth+'"\n') if auth else ''
            if body is not None:
                args += ['-H','Origin: https://'+HOST,'-H','Content-Type: application/json']
                config += 'data-binary = '+json.dumps(json.dumps(body))+'\n'
            return run(*args,input=config)
        try:
            run('up','-d','--wait')
            assert probe('/',port=80).endswith('|308')
            assert probe('/','sellersho.com') == 'primary|200'
            assert probe('/d/example').endswith('|401')
            assert probe('/d/example',auth='invalid').endswith('|401')
            assert probe('/metrics',auth=password).endswith('|404')
            assert probe('/',auth=password).endswith('|302')
            if collectors:
                dashboard = '/api/dashboards/uid/sellersho-capacity'
                assert probe(dashboard,auth=password).endswith('|401')
                assert probe('/login',auth=password,session=True,
                             body={'user':'admin','password':admin}).endswith('|200')
                response = probe(dashboard,auth=password,session=True)
                assert response.endswith('|200')
                loaded = json.loads(response[:-4])['dashboard']
                expected = json.loads((obs/'dashboard.json').read_bytes())
                assert {p['id'] for p in loaded['panels']} == {p['id'] for p in expected['panels']}
                ds = json.loads(probe('/api/datasources/name/Prometheus',auth=password,session=True)[:-4])
                print('PASS: real Grafana login,',len(loaded['panels']),'panels and datasource provisioning')
                if not options.collectors:
                    return
                query = '/api/datasources/proxy/uid/'+ds['uid']+'/api/v1/query?query=vector%281%29'
                result = probe(query,auth=password,session=True)
                assert result.endswith('|200') and json.loads(result[:-4])['data']['result'][0]['value'][1]=='1'
                print('PASS: Prometheus query through Grafana')
                return
            assert probe('/d/example',auth=password) == 'grafana-login|200'
            run('stop','fake','gateway')
            assert probe('/d/example').endswith('|502')
            assert probe('/','sellersho.com') == 'primary|200'
            run('start','gateway','fake')
            assert probe('/d/example',auth=password) == 'grafana-login|200'
            print('PASS: redirects, TLS, authentication, header stripping, blocked metrics, outage and recovery')
        finally:
            run('down','-v','--remove-orphans')


if __name__ == '__main__':
    main()
