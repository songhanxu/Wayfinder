resolver 127.0.0.11 valid=10s ipv6=off;
set $lushu_backend lushu:8787;
client_max_body_size 2m;
limit_req zone=lushu_api burst=30 nodelay;
limit_req_status 429;
location / {
    proxy_pass http://$lushu_backend;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 120s;
}
