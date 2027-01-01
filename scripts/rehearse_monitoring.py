"""Exercise the HTTPS boundary without publishing any ports or contacting a CA."""
import json
from pathlib import Path
import secrets
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
HOST = 'monitoring.sellersho.com'
IMAGE = 'caddy:2-alpine'


def main():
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
        (base/'compose.json').write_text(json.dumps(dict(services=dict(edge=edge,gateway=gateway,
                                                                       fake=fake),volumes=dict(sock={}))))
        def probe(path, host=HOST, auth=None, port=443):
            url = ('https' if port == 443 else 'http')+'://'+host+path
            args = ['exec','-T','edge','curl','--noproxy','*','--silent','--show-error',
                    '--retry','4','--retry-connrefused','--max-time','5',
                    '--resolve',f'{host}:{port}:127.0.0.1','--cacert',
                    '/data/caddy/pki/authorities/local/root.crt','-H','X-WEBAUTH-USER: spoof',
                    '-w','|%{http_code}','--config','-',url]
            return run(*args,input=('user = "viewer:'+auth+'"\n') if auth else '')
        try:
            run('up','-d','--wait')
            assert probe('/',port=80).endswith('|308')
            assert probe('/','sellersho.com') == 'primary|200'
            assert probe('/d/example').endswith('|401')
            assert probe('/d/example',auth='invalid').endswith('|401')
            assert probe('/metrics',auth=password).endswith('|404')
            assert probe('/',auth=password).endswith('|302')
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
