"""Independent PyJWT/cryptography verification of Rust-issued EdDSA ID tokens."""
import base64
import time
import jwt
from jwt import InvalidAudienceError, InvalidIssuerError, InvalidSignatureError, InvalidAlgorithmError, ExpiredSignatureError

def validate_id_token(token, jwks, issuer, audience, nonce, subject, started_at):
    header=jwt.get_unverified_header(token)
    assert header['alg']=='RS256' and isinstance(header.get('kid'),str)
    matches=[key for key in jwks['keys'] if key.get('kid')==header['kid']]
    assert len(matches)==1, 'ID token must select a unique published key'
    key=jwt.PyJWK.from_dict(matches[0]).key
    options={'require':['iss','sub','aud','exp','iat','auth_time','amr','acr','nonce']}
    claims=jwt.decode(token,key,algorithms=['RS256'],issuer=issuer,audience=audience,options=options)
    assert claims['sub']==subject
    def require_nonce(expected_nonce):
        if claims['nonce']!=expected_nonce:raise jwt.InvalidTokenError('nonce mismatch')
    require_nonce(nonce)
    assert claims['aud']==audience or claims.get('azp')==audience
    assert claims['amr']==['pwd'] and claims['acr']=='urn:identity:loa:1'
    assert started_at-5<=claims['auth_time']<=claims['iat']<=int(time.time())+5
    assert claims['exp']-claims['iat']==900
    for bad_issuer,bad_audience,error in [(issuer+'/wrong',audience,InvalidIssuerError),(issuer,'other-client',InvalidAudienceError)]:
        try:jwt.decode(token,key,algorithms=['RS256'],issuer=bad_issuer,audience=bad_audience,options=options)
        except error:pass
        else:raise AssertionError('invalid issuer/audience accepted')
    header_part,body_part,signature=token.split('.')
    raw=bytearray(base64.urlsafe_b64decode(signature+'='*((-len(signature))%4)));raw[0]^=1
    tampered='.'.join([header_part,body_part,base64.urlsafe_b64encode(raw).decode().rstrip('=')])
    try:jwt.decode(tampered,key,algorithms=['RS256'],issuer=issuer,audience=audience)
    except InvalidSignatureError:pass
    else:raise AssertionError('tampered signature accepted')
    try:jwt.decode(token,key,algorithms=['EdDSA'],issuer=issuer,audience=audience)
    except InvalidAlgorithmError:pass
    else:raise AssertionError('algorithm mismatch accepted')
    # Use PyJWT's claim validator at a future time without changing the token's signature.
    try:jwt.api_jwt.PyJWT()._validate_exp(claims,claims['exp']+1,0)
    except ExpiredSignatureError:pass
    else:raise AssertionError('expired token accepted')
    try:require_nonce(nonce+'wrong')
    except jwt.InvalidTokenError:pass
    else:raise AssertionError('nonce mismatch accepted')
